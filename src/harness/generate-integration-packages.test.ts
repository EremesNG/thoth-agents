import { spawnSync } from 'node:child_process';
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
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import { claudeCodeAdapter } from './adapters/claude-code';
import { piAdapter } from './adapters/pi';
import {
  CODEX_ONLY_SKILL_NAMES,
  THOTH_OWNED_SKILL_NAMES,
} from './core/owned-skills';
import { renderGateHookScript } from './gate-hook-script';
import {
  formatIntegrationDiagnostic,
  generateIntegrationPackages,
  getIntegrationDiagnosticExitCode,
  prepareIntegrationDiagnostics,
} from './generate-integration-packages';

function listFiles(root: string, current = root): string[] {
  return readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
    const path = join(current, entry.name);
    return entry.isDirectory()
      ? listFiles(root, path)
      : [relative(root, path).split(sep).join('/')];
  });
}

describe('generateIntegrationPackages', () => {
  const packageVersion = (
    JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      version: string;
    }
  ).version;

  test('writes one shared native Codex and Claude plugin bundle without package marketplaces', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-integration-packages-'));
    try {
      writeFileSync(
        join(dir, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: packageVersion })}\n`,
      );

      const result = generateIntegrationPackages({ projectRoot: dir });
      const piRoot = join(dir, 'pi');
      const piAgents = piAdapter.render({ projectRoot: dir }).artifacts;
      expect(listFiles(piRoot).sort()).toEqual(
        [
          '.thoth-agents-assets.json',
          ...piAgents.map((artifact) => artifact.path),
        ].sort(),
      );
      const provenance = JSON.parse(
        readFileSync(join(piRoot, '.thoth-agents-assets.json'), 'utf8'),
      );
      expect(provenance).toMatchObject({
        schemaVersion: 1,
        owner: 'thoth-agents',
      });
      expect(Object.keys(provenance.files).sort()).toEqual(
        piAgents.map((artifact) => artifact.path).sort(),
      );
      const pluginRoot = join(dir, 'plugin');
      const canonicalClaudeAgents = claudeCodeAdapter
        .render({ projectRoot: dir })
        .artifacts.filter((artifact) => artifact.path.startsWith('agents/'));
      const codexManifest = JSON.parse(
        readFileSync(join(pluginRoot, '.codex-plugin', 'plugin.json'), 'utf8'),
      ) as Record<string, unknown>;
      const claudeManifest = JSON.parse(
        readFileSync(join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8'),
      ) as Record<string, unknown>;

      expect(result.written).toEqual(
        expect.arrayContaining([
          join(pluginRoot, '.codex-plugin', 'plugin.json'),
          join(pluginRoot, '.claude-plugin', 'plugin.json'),
        ]),
      );
      expect(result.written).not.toContain(
        join(dir, '.agents', 'plugins', 'marketplace.json'),
      );
      expect(result.written).not.toContain(
        join(dir, '.claude-plugin', 'marketplace.json'),
      );
      expect(
        existsSync(join(dir, '.agents', 'plugins', 'marketplace.json')),
      ).toBe(false);
      expect(existsSync(join(dir, '.claude-plugin', 'marketplace.json'))).toBe(
        false,
      );
      const packageFiles = (
        JSON.parse(
          readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
        ) as {
          files: string[];
        }
      ).files;
      expect(packageFiles).not.toContain('.agents/plugins/marketplace.json');
      expect(packageFiles).not.toContain('.claude-plugin/marketplace.json');
      expect(codexManifest).toMatchObject({
        name: 'thoth-agents',
        version: packageVersion,
        skills: './codex-skills/',
        mcpServers: './codex.mcp.json',
      });
      expect(
        listFiles(pluginRoot).filter((path) => path.endsWith('.toml')),
      ).toEqual([]);
      expect(codexManifest.description).not.toMatch(/requires.*CLI/);
      const readPayload = (name: string) =>
        readFileSync(
          join(pluginRoot, `codex-hooks/payloads/${name}.md`),
          'utf8',
        );
      const root = readPayload('root');
      expect(root).toContain('codex-hooks/payloads');
      expect(root).toMatch(/v1.*thread ID.*one-to-one/);
      expect(root).toMatch(/v2.*FINAL_ANSWER.*task path/);
      const skill = readFileSync(
        join(pluginRoot, 'skills/thoth-sdd/SKILL.md'),
        'utf8',
      ).replace(/\s+/g, ' ');
      expect(skill).toMatch(
        /SessionStart.*unavailable.*codex-hooks\/payloads\/root.md/,
      );
      expect(skill).toMatch(/missing.*block dispatch/i);
      expect(readPayload('worker')).toContain('authorized writes');
      expect(readPayload('oracle')).toContain(
        'Do not edit files, run mutating commands, delegate, or approve your own work',
      );
      expect(codexManifest.hooks).toBe('./codex-hooks/hooks.json');
      expect(claudeManifest.hooks).toBe('./claude-hooks/hooks.json');
      expect(
        readFileSync(join(pluginRoot, 'thoth-hooks/gate-verdict.mjs'), 'utf8'),
      ).toBe(renderGateHookScript());
      expect(existsSync(join(pluginRoot, 'claude-hooks/hooks.json'))).toBe(
        true,
      );
      expect(existsSync(join(pluginRoot, 'hooks'))).toBe(false);
      expect(existsSync(join(pluginRoot, 'hooks', 'hooks.json'))).toBe(false);
      expect(existsSync(join(pluginRoot, 'codex-hooks', 'context.cjs'))).toBe(
        true,
      );
      expect(
        readdirSync(join(pluginRoot, 'codex-hooks', 'payloads')).sort(),
      ).toEqual(['oracle.md', 'root.md', 'worker.md']);
      expect(claudeManifest).toMatchObject({
        name: 'thoth-agents',
        version: packageVersion,
      });
      expect(readdirSync(join(pluginRoot, 'agents')).sort()).toEqual([
        'oracle.md',
        'orchestrator.md',
        'worker.md',
      ]);
      expect(canonicalClaudeAgents).toHaveLength(3);
      for (const artifact of canonicalClaudeAgents) {
        expect(readFileSync(join(pluginRoot, artifact.path), 'utf8')).toBe(
          artifact.content,
        );
      }
      expect(existsSync(join(pluginRoot, 'settings.json'))).toBe(true);
      expect(existsSync(join(pluginRoot, '.mcp.json'))).toBe(true);
      expect(existsSync(join(pluginRoot, 'codex.mcp.json'))).toBe(true);
      for (const skill of THOTH_OWNED_SKILL_NAMES) {
        expect(
          existsSync(join(pluginRoot, 'skills', skill, 'SKILL.md')),
          `Shared bundle ${skill}`,
        ).toBe(true);
      }
      // Claude reads skills/ (six shared skills); Codex reads codex-skills/
      // (the same six once, plus Codex-only skills), both from one source.
      expect(readdirSync(join(pluginRoot, 'skills')).sort()).toEqual(
        [...THOTH_OWNED_SKILL_NAMES].sort(),
      );
      expect(readdirSync(join(pluginRoot, 'codex-skills')).sort()).toEqual(
        [...THOTH_OWNED_SKILL_NAMES, ...CODEX_ONLY_SKILL_NAMES].sort(),
      );
      for (const skill of THOTH_OWNED_SKILL_NAMES)
        for (const file of listFiles(join(pluginRoot, 'skills', skill)))
          expect(
            readFileSync(join(pluginRoot, 'codex-skills', skill, file)),
            `${skill}/${file}`,
          ).toEqual(readFileSync(join(pluginRoot, 'skills', skill, file)));
      for (const skill of CODEX_ONLY_SKILL_NAMES) {
        expect(
          readFileSync(
            join(pluginRoot, 'codex-skills', skill, 'SKILL.md'),
            'utf8',
          ),
        ).toBe(
          readFileSync(
            join(process.cwd(), 'codex-skills', skill, 'SKILL.md'),
            'utf8',
          ),
        );
        // Pi discovers ./skills directly; Codex-only sources stay outside it.
        expect(existsSync(join(process.cwd(), 'skills', skill))).toBe(false);
      }
      expect(
        existsSync(
          join(pluginRoot, 'skills', 'thoth-sdd', 'templates', 'change.md'),
        ),
      ).toBe(true);
      expect(
        existsSync(
          join(
            pluginRoot,
            'skills',
            'plan-reviewer',
            'templates',
            'plan-review.md',
          ),
        ),
      ).toBe(false);
      for (const skill of [
        'simplify',
        'tdd',
        'progressive-context-router',
        'grill-me',
      ]) {
        expect(
          existsSync(join(pluginRoot, 'skills', skill, 'SKILL.md')),
          `Shared bundle ${skill}`,
        ).toBe(false);
      }
      expect(
        listFiles(pluginRoot).some((path) =>
          path.includes(join('thoth-init', 'assets', 'codex-agents')),
        ),
      ).toBe(false);
      expect(listFiles(pluginRoot).some((path) => path.endsWith('.toml'))).toBe(
        false,
      );
      expect(
        existsSync(
          join(pluginRoot, 'skills', 'thoth-init', 'scripts', 'init.mjs'),
        ),
      ).toBe(true);
      const initContract = readFileSync(
        join(pluginRoot, 'skills', 'thoth-init', 'SKILL.md'),
        'utf8',
      );
      const initScript = readFileSync(
        join(pluginRoot, 'skills', 'thoth-init', 'scripts', 'init.mjs'),
        'utf8',
      );
      expect(initContract).toContain('`.thoth/changes/archive/`');
      expect(initContract).toContain('`.thoth/specs/`');
      expect(initContract).toContain('`.thoth/constitution.md`');
      expect(initContract).not.toContain('--harness');
      expect(initScript).not.toContain("'.agents'");
      expect(initScript).not.toContain('OWNED_SKILL_NAMES');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('runs both generated hook commands from outside a plugin path containing spaces', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth gate commands-'));
    try {
      generateIntegrationPackages({ projectRoot: dir });
      const pluginRoot = join(dir, 'plugin');
      const codex = JSON.parse(
        readFileSync(join(pluginRoot, 'codex-hooks/hooks.json'), 'utf8'),
      );
      const claude = JSON.parse(
        readFileSync(join(pluginRoot, 'claude-hooks/hooks.json'), 'utf8'),
      );
      const codexHandler = codex.hooks.PostToolUse[0].hooks[0];
      expect(codexHandler.commandWindows).toBe(codexHandler.command);
      const claudeCommand = claude.hooks.PostToolUse[0].hooks[0].command;
      const message = '```thoth-result\n{}\n```';
      const cases = [
        {
          args: ['-e', codexHandler.command.slice('node -e "'.length, -1)],
          payload: {
            tool_name: 'multi_agent_v1wait_agent',
            tool_response: JSON.stringify({
              status: { 'thread-123': { completed: message } },
              timed_out: false,
            }),
          },
        },
        {
          args: [
            claudeCommand
              .slice('node "'.length, -1)
              .replace(`\${CLAUDE_PLUGIN_ROOT}`, pluginRoot),
          ],
          payload: {
            tool_name: 'Agent',
            tool_input: { subagent_type: 'thoth-agents:oracle' },
            tool_response: {
              status: 'completed',
              content: [{ type: 'text', text: message }],
            },
          },
        },
      ];
      for (const { args, payload } of cases) {
        const output = spawnSync(process.execPath, args, {
          cwd: tmpdir(),
          env: { ...process.env, PLUGIN_ROOT: pluginRoot },
          input: JSON.stringify({
            hook_event_name: 'PostToolUse',
            cwd: dir,
            ...payload,
          }),
          encoding: 'utf8',
          timeout: 5_000,
        });
        expect(output.error).toBeUndefined();
        expect(output.status).toBe(0);
        expect(output.stderr).toBe('');
        expect(JSON.parse(output.stdout)).toEqual({
          hookSpecificOutput: {
            hookEventName: 'PostToolUse',
            additionalContext: expect.stringMatching(/^thoth-gate-verdict /),
          },
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('replaces stale shared output and removes legacy integration bundles', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-integration-packages-'));
    try {
      writeFileSync(
        join(dir, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: packageVersion })}\n`,
      );
      const pluginRoot = join(dir, 'plugin');
      const codexRoot = join(dir, 'integrations', 'codex');
      const claudeRoot = join(dir, 'integrations', 'claude-code');
      for (const root of [pluginRoot, codexRoot, claudeRoot]) {
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, 'stale.txt'), 'stale');
      }

      generateIntegrationPackages({ projectRoot: dir });

      expect(existsSync(join(pluginRoot, 'stale.txt'))).toBe(false);
      expect(existsSync(codexRoot)).toBe(false);
      expect(existsSync(claudeRoot)).toBe(false);
      expect(existsSync(join(dir, 'integrations'))).toBe(false);
      expect(
        readFileSync(join(pluginRoot, 'codex.mcp.json'), 'utf8'),
      ).not.toContain('thoth_mem');
      expect(readFileSync(join(pluginRoot, '.mcp.json'), 'utf8')).not.toContain(
        'thoth_mem',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('preserves unrelated content under the legacy integrations root', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-integration-packages-'));
    try {
      writeFileSync(
        join(dir, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: packageVersion })}\n`,
      );
      const unrelatedFile = join(dir, 'integrations', 'custom', 'keep.txt');
      mkdirSync(join(dir, 'integrations', 'custom'), { recursive: true });
      writeFileSync(unrelatedFile, 'keep');

      generateIntegrationPackages({ projectRoot: dir });

      expect(readFileSync(unrelatedFile, 'utf8')).toBe('keep');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('keeps the committed shared plugin and Pi assets synchronized with the generator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-integration-sync-'));
    try {
      writeFileSync(
        join(dir, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: packageVersion })}\n`,
      );
      generateIntegrationPackages({ projectRoot: dir });

      for (const relativeRoot of ['plugin', 'pi']) {
        const generatedRoot = join(dir, relativeRoot);
        const committedRoot = join(process.cwd(), relativeRoot);
        const generatedFiles = listFiles(generatedRoot).sort();
        expect(listFiles(committedRoot).sort(), relativeRoot).toEqual(
          generatedFiles,
        );
        for (const path of generatedFiles) {
          expect(
            readFileSync(join(committedRoot, path)),
            `${relativeRoot}/${path}`,
          ).toEqual(readFileSync(join(generatedRoot, path)));
        }
      }
      expect(existsSync(join(process.cwd(), 'integrations'))).toBe(false);

      expect(
        existsSync(
          join(process.cwd(), '.agents', 'plugins', 'marketplace.json'),
        ),
      ).toBe(false);
      expect(
        existsSync(join(process.cwd(), '.claude-plugin', 'marketplace.json')),
      ).toBe(false);
      expect(
        existsSync(join(dir, '.agents', 'plugins', 'marketplace.json')),
      ).toBe(false);
      expect(existsSync(join(dir, '.claude-plugin', 'marketplace.json'))).toBe(
        false,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('presents recoverable capability gaps once without failing the build', () => {
    const report = prepareIntegrationDiagnostics([
      {
        severity: 'error',
        code: 'codex.context.parent_injection.unvalidated',
        message: 'Parent context is not machine-enforced.',
        fallback: 'instruction-only',
      },
      {
        severity: 'warning',
        code: 'codex.context.parent_injection.unvalidated',
        message: 'Duplicate governance diagnostic.',
        fallback: 'instruction-only',
      },
      {
        severity: 'warning',
        code: 'codex.permission.memory.enforcement_gap',
        message: 'Per-agent permission enforcement is unavailable.',
        fallback: 'instruction-only',
      },
    ]);

    expect(report).toEqual([
      {
        level: 'capability-gap',
        code: 'codex.context.parent_injection.unvalidated',
        message: 'Parent context is not machine-enforced.',
        fallback: 'instruction-only',
        fatal: false,
      },
      {
        level: 'capability-gap',
        code: 'codex.permission.memory.enforcement_gap',
        message: 'Per-agent permission enforcement is unavailable.',
        fallback: 'instruction-only',
        fatal: false,
      },
    ]);
    expect(getIntegrationDiagnosticExitCode(report)).toBe(0);
    expect(formatIntegrationDiagnostic(report[0])).toBe(
      'capability-gap (non-fatal): codex.context.parent_injection.unvalidated — Parent context is not machine-enforced. [fallback: instruction-only]',
    );
  });

  test('reserves fatal errors and a nonzero exit code for diagnostics without recovery', () => {
    const report = prepareIntegrationDiagnostics([
      {
        severity: 'error',
        code: 'integration.artifact.write_failed',
        message: 'A required artifact could not be written.',
        fallback: 'none',
      },
    ]);

    expect(report).toEqual([
      {
        level: 'error',
        code: 'integration.artifact.write_failed',
        message: 'A required artifact could not be written.',
        fallback: 'none',
        fatal: true,
      },
    ]);
    expect(getIntegrationDiagnosticExitCode(report)).toBe(1);
    expect(formatIntegrationDiagnostic(report[0])).toBe(
      'error: integration.artifact.write_failed — A required artifact could not be written.',
    );
  });
});
