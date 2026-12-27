import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { writePiPackageReceipt } from './cli/pi-package-receipt';
import piExtension, { type PiExtensionApi } from './pi';

type PiHandler = Parameters<PiExtensionApi['on']>[1];

const SOURCE = 'npm:thoth-agents@0.3.12';
const ROLES = ['explorer', 'designer', 'oracle', 'worker'] as const;
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'thoth-pi-project-runtime-'));
  roots.push(root);
  const packageRoot = join(root, 'package');
  mkdirSync(join(packageRoot, 'pi', 'agents'), { recursive: true });
  for (const role of ROLES)
    writeFileSync(
      join(packageRoot, 'pi', 'agents', `thoth-${role}.md`),
      `---\nname: thoth-${role}\nmanaged-by: thoth-agents\n---\n`,
    );
  const cwd = join(root, 'project');
  const piRoot = join(root, 'home', '.pi', 'agent');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(piRoot, { recursive: true });
  return { root, packageRoot, cwd, piRoot };
}

function declare(cwd: string, source = SOURCE): void {
  mkdirSync(join(cwd, '.pi'), { recursive: true });
  writeFileSync(
    join(cwd, '.pi', 'settings.json'),
    JSON.stringify({ packages: [source] }),
  );
}

function receipt(cwd: string, source = SOURCE): void {
  const result = writePiPackageReceipt(
    {
      schemaVersion: 1,
      owner: 'thoth-agents',
      scope: 'project',
      packageName: 'thoth-agents',
      source,
      installSource: source,
      version: '0.3.12',
      manifestSha256: 'a'.repeat(64),
      extensionSha256: 'b'.repeat(64),
    },
    { scope: 'project', projectRoot: cwd },
  );
  expect(result.success).toBe(true);
}

function snapshot(root: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else entries[path] = readFileSync(path).toString('hex');
    }
  };
  walk(root);
  return entries;
}

function seedGlobalLibrarian(piRoot: string): void {
  const retired = readFileSync(
    new URL('./cli/fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
    'utf8',
  );
  for (const [name, content] of [
    ['thoth-librarian.md', retired],
    [
      'thoth-explorer.md',
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\ndisallowed_tools: fetch_content\n---\n',
    ],
  ] as const) {
    const path = join(piRoot, 'agents', name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

function seedProjectLibrarianOverlay(cwd: string): string {
  const overlay = join(cwd, '.pi', 'subagents.json');
  writeFileSync(
    overlay,
    JSON.stringify({
      agents: { librarian: { tools: { add: ['custom_docs'] } } },
    }),
  );
  return overlay;
}

function startSession(
  paths: ReturnType<typeof sandbox>,
  trust: 'trusted' | 'untrusted' | 'unknown' = 'trusted',
): ReturnType<typeof vi.fn> {
  const handlers = new Map<string, PiHandler>();
  const notify = vi.fn();
  piExtension(
    { on: (name, handler) => handlers.set(name, handler) },
    { packageRoot: paths.packageRoot, piRoot: paths.piRoot },
  );
  handlers.get('session_start')?.(
    {},
    {
      cwd: paths.cwd,
      ui: { notify },
      ...(trust === 'unknown'
        ? {}
        : { isProjectTrusted: () => trust === 'trusted' }),
    },
  );
  return notify;
}

const projectAgents = (cwd: string) => join(cwd, '.pi', 'agents');

describe('Pi runtime project scope (D-5)', () => {
  test.each([
    'matching',
    'missing',
    'unowned',
  ] as const)('preserves local Designer grants regardless of trusted activation (%s)', (mode) => {
    const paths = sandbox();
    declare(paths.cwd);
    if (mode !== 'missing') receipt(paths.cwd);
    if (mode === 'unowned') {
      mkdirSync(projectAgents(paths.cwd), { recursive: true });
      writeFileSync(
        join(projectAgents(paths.cwd), 'thoth-worker.md'),
        'operator-owned',
      );
    }
    const overlay = join(paths.cwd, '.pi/subagents.json');
    const original = {
      agents: { 'thoth-designer': { tools: { add: ['art_*'] } } },
    };
    writeFileSync(overlay, JSON.stringify(original));
    const before = snapshot(paths.piRoot);
    const notify = startSession(paths);
    expect(snapshot(paths.piRoot)).toEqual(before);
    expect(JSON.parse(readFileSync(overlay, 'utf8'))).toEqual(original);
    if (mode === 'matching')
      expect(notify).not.toHaveBeenCalledWith(
        expect.stringContaining(overlay),
        'warning',
      );
  });

  test('upgrades v0.21 global and project agents once, keeping Explorer and Designer grants separate', () => {
    const paths = sandbox();
    declare(paths.cwd);
    receipt(paths.cwd);
    const project = join(paths.cwd, '.pi');
    const explorerOverlay = {
      model: 'project/research',
      tools: { add: ['research_only'], remove: ['bash'] },
    };
    const overlay = join(project, 'subagents.json');
    writeFileSync(
      overlay,
      JSON.stringify({
        agents: {
          'thoth-explorer': explorerOverlay,
          'thoth-designer': { tools: { add: ['art_overlay'] } },
        },
      }),
    );
    for (const root of [paths.piRoot, project]) {
      const agents = join(root, 'agents');
      mkdirSync(agents, { recursive: true });
      for (const role of ['designer', 'explorer']) {
        const content = readFileSync(
          new URL(
            `./cli/fixtures/pi-v0.21-retired-${role}.md`,
            import.meta.url,
          ),
          'utf8',
        );
        writeFileSync(
          join(agents, `thoth-${role}.md`),
          content
            .replace(/^tools:.*/m, `tools: read, ${role}_only`)
            .replace(/^model:.*/m, 'model: operator/model'),
        );
      }
      writeFileSync(
        join(agents, 'thoth-worker.md'),
        '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: read\n---\nPrevious Worker',
      );
    }
    for (const root of [paths.piRoot, project]) {
      const session = root === project ? paths : { ...paths, cwd: paths.root };
      const before = snapshot(paths.piRoot);
      startSession(session);
      const once = snapshot(root);
      startSession(session);
      expect(snapshot(root)).toEqual(once);
      if (root === project) expect(snapshot(paths.piRoot)).toEqual(before);
      const agents = join(root, 'agents');
      const explorer = readFileSync(join(agents, 'thoth-explorer.md'), 'utf8');
      expect(explorer).not.toContain('You are explorer.');
      expect(explorer).toContain('operator/model');
      expect(explorer).toContain('read, explorer_only');
      expect(existsSync(join(agents, 'thoth-explorer.md.bak'))).toBe(false);
      const designer = readFileSync(join(agents, 'thoth-designer.md'), 'utf8');
      expect(designer).toContain('operator/model');
      expect(designer).toContain('read, designer_only');
      expect(existsSync(join(agents, 'thoth-designer.md.bak'))).toBe(false);
      expect(readFileSync(join(agents, 'thoth-worker.md'), 'utf8')).toMatch(
        /^tools: "?read"?$/m,
      );
    }
    expect(JSON.parse(readFileSync(overlay, 'utf8')).agents).toEqual({
      'thoth-explorer': explorerOverlay,
      'thoth-designer': { tools: { add: ['art_overlay'] } },
    });
  });

  test('keeps a global live role overlay even when the package is project scoped', () => {
    const paths = sandbox();
    declare(paths.cwd);
    receipt(paths.cwd);
    const source = join(paths.piRoot, 'subagents', 'thoth-explorer.md');
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, '---\ntools: read, bash\n---\n');
    const overlay = join(paths.cwd, '.pi/subagents.json');
    const before = JSON.stringify({
      agents: {
        'thoth-explorer': { tools: { add: ['web_search'], remove: ['bash'] } },
      },
    });
    writeFileSync(overlay, before);
    const notify = startSession(paths);
    expect(readFileSync(overlay, 'utf8')).toBe(before);
    expect(notify).not.toHaveBeenCalledWith(
      expect.stringContaining(source),
      'warning',
    );
  });

  test('a trusted project with a declaration and matching receipt syncs specialists only into the project', () => {
    const paths = sandbox();
    declare(paths.cwd);
    receipt(paths.cwd);
    const before = snapshot(paths.piRoot);

    startSession(paths);

    for (const role of ROLES)
      expect(
        existsSync(join(projectAgents(paths.cwd), `thoth-${role}.md`)),
      ).toBe(true);
    expect(snapshot(paths.piRoot)).toEqual(before);
    expect(existsSync(join(paths.piRoot, 'agents'))).toBe(false);
  });

  test.each([
    'untrusted',
    'unknown',
  ] as const)('%s native trust prevents project and global writes despite a matching receipt', (trust) => {
    const paths = sandbox();
    declare(paths.cwd);
    receipt(paths.cwd);
    seedProjectLibrarianOverlay(paths.cwd);
    seedGlobalLibrarian(paths.piRoot);
    const projectBefore = snapshot(paths.cwd);
    const globalBefore = snapshot(paths.piRoot);

    const notify = startSession(paths, trust);

    expect(existsSync(projectAgents(paths.cwd))).toBe(false);
    expect(snapshot(paths.cwd)).toEqual(projectBefore);
    expect(snapshot(paths.piRoot)).toEqual(globalBefore);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining(
        'Skipped Pi project writes: native project trust',
      ),
      'warning',
    );
  });

  test('declaration without a receipt skips sync with a diagnostic and no global write', () => {
    const paths = sandbox();
    declare(paths.cwd);
    const before = snapshot(paths.piRoot);

    const notify = startSession(paths);

    expect(existsSync(projectAgents(paths.cwd))).toBe(false);
    expect(snapshot(paths.piRoot)).toEqual(before);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('receipt'),
      'warning',
    );
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('Skipped Pi project specialist sync'),
      'warning',
    );
  });

  test('a receipt bound to a different source does not authorize sync', () => {
    const paths = sandbox();
    declare(paths.cwd, 'npm:thoth-agents@0.3.13');
    receipt(paths.cwd);

    const notify = startSession(paths);

    expect(existsSync(projectAgents(paths.cwd))).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('not declared'),
      'warning',
    );
  });

  test('an invalid receipt does not authorize sync', () => {
    const paths = sandbox();
    declare(paths.cwd);
    mkdirSync(join(paths.cwd, '.thoth-agents'), { recursive: true });
    writeFileSync(join(paths.cwd, '.thoth-agents', 'pi-package.json'), '{}');

    const notify = startSession(paths);

    expect(existsSync(projectAgents(paths.cwd))).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('invalid'),
      'warning',
    );
  });

  test('no declaration keeps the existing user behavior', () => {
    const paths = sandbox();
    // A receipt alone is not evidence of project scope.
    receipt(paths.cwd);

    startSession(paths, 'unknown');

    for (const role of ROLES)
      expect(existsSync(join(paths.piRoot, 'agents', `thoth-${role}.md`))).toBe(
        true,
      );
    expect(existsSync(projectAgents(paths.cwd))).toBe(false);
  });

  test('declarations of unrelated packages do not make the directory project-scoped', () => {
    const paths = sandbox();
    declare(paths.cwd, 'npm:some-other-package@1.0.0');

    startSession(paths);

    expect(existsSync(join(paths.piRoot, 'agents', 'thoth-worker.md'))).toBe(
      true,
    );
  });

  test.each([
    'with a matching receipt',
    'without a receipt',
  ])('migratable global librarian definitions stay byte-identical (%s)', (mode) => {
    const paths = sandbox();
    seedGlobalLibrarian(paths.piRoot);
    declare(paths.cwd);
    if (mode === 'with a matching receipt') receipt(paths.cwd);
    const before = snapshot(paths.piRoot);

    startSession(paths);
    startSession(paths);

    expect(snapshot(paths.piRoot)).toEqual(before);
    expect(existsSync(join(paths.piRoot, 'agents', 'thoth-librarian.md'))).toBe(
      true,
    );
    expect(existsSync(join(paths.piRoot, 'agents', 'thoth-worker.md'))).toBe(
      false,
    );
  });

  test.each([
    true,
    false,
  ])('reports project profile and overlay settings without transferring them (receipt: %s)', (withReceipt) => {
    const paths = sandbox();
    seedGlobalLibrarian(paths.piRoot);
    declare(paths.cwd);
    if (withReceipt) receipt(paths.cwd);
    const overlay = seedProjectLibrarianOverlay(paths.cwd);
    const profile = join(paths.cwd, '.pi/thoth/profiles.json');
    const content = JSON.stringify({
      version: 1,
      active: 'custom',
      profiles: {
        custom: { agents: { 'thoth-librarian': { model: 'retired/model' } } },
      },
    });
    mkdirSync(dirname(profile), { recursive: true });
    writeFileSync(profile, content);
    const before = snapshot(paths.piRoot);
    const notify = startSession(paths);
    for (const file of [profile, overlay])
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(file),
        'warning',
      );
    expect(readFileSync(profile, 'utf8')).toBe(content);
    expect(snapshot(paths.piRoot)).toEqual(before);
    if (withReceipt)
      expect(
        readFileSync(join(projectAgents(paths.cwd), 'thoth-worker.md'), 'utf8'),
      ).not.toMatch(/retired\/model|custom_docs/);
  });

  test('the project overlay stays inert without touching global files', () => {
    const paths = sandbox();
    seedGlobalLibrarian(paths.piRoot);
    declare(paths.cwd);
    const overlay = seedProjectLibrarianOverlay(paths.cwd);
    const before = snapshot(paths.piRoot);

    startSession(paths);

    expect(JSON.parse(readFileSync(overlay, 'utf8'))).toEqual({
      agents: { librarian: { tools: { add: ['custom_docs'] } } },
    });
    expect(snapshot(paths.piRoot)).toEqual(before);
  });
});
