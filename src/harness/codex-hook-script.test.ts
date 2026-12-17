import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { generateIntegrationPackages } from './generate-integration-packages';

describe('Codex hook command runtime', () => {
  test('delivers root from the generated plugin with an empty host home', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-hooks-'));
    try {
      const home = join(dir, 'clean home');
      mkdirSync(home);
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ version: '1.0.0' }),
      );
      generateIntegrationPackages({ projectRoot: dir });
      const plugin = join(dir, 'plugin');
      const manifest = JSON.parse(
        readFileSync(join(plugin, '.codex-plugin/plugin.json'), 'utf8'),
      );
      const declarations = JSON.parse(
        readFileSync(join(plugin, manifest.hooks), 'utf8'),
      );
      const session = declarations.hooks.SessionStart[0];
      const command = session.hooks[0].command;
      // Execute the exact portable loader without a shell, from outside the plugin.
      const loader = command.slice('node -e "'.length, -1);
      const run = (input: string) => {
        const output = spawnSync(process.execPath, ['-e', loader], {
          input,
          encoding: 'utf8',
          cwd: home,
          env: {
            ...process.env,
            PLUGIN_ROOT: plugin,
            HOME: home,
            USERPROFILE: home,
            CODEX_HOME: home,
          },
          timeout: 5_000,
        });
        expect(output.error).toBeUndefined();
        expect(output.status).toBe(0);
        expect(output.stderr).toBe('');
        return output.stdout;
      };
      const root = readFileSync(
        join(plugin, 'codex-hooks/payloads/root.md'),
        'utf8',
      );
      for (const source of ['startup', 'resume', 'clear', 'compact']) {
        expect(new RegExp(session.matcher).test(source)).toBe(true);
        const result = JSON.parse(
          run(JSON.stringify({ hook_event_name: 'SessionStart', source })),
        );
        expect(result.hookSpecificOutput).toEqual({
          hookEventName: 'SessionStart',
          additionalContext: `${root}\nPlugin root: ${JSON.stringify(plugin)}`,
        });
      }
      expect(readdirSync(home)).toEqual([]);
      expect(declarations.hooks.SubagentStart).toBeUndefined();
      for (const input of [
        '',
        '{',
        'null',
        '[]',
        '42',
        '"text"',
        '{}',
        JSON.stringify({ hook_event_name: 'Stop' }),
        ...[
          'worker',
          'oracle',
          'unknown',
          'orchestrator',
          'thoth-agents-oracle',
          '../root',
          'constructor',
          null,
          {},
        ].map((agent_type) =>
          JSON.stringify({ hook_event_name: 'SubagentStart', agent_type }),
        ),
      ])
        expect(run(input), input).toBe('');
      rmSync(join(plugin, 'codex-hooks/payloads/root.md'));
      expect(
        JSON.parse(run('{"hook_event_name":"SessionStart"}')).hookSpecificOutput
          .additionalContext,
      ).toMatch(/root instructions unavailable.*block dispatch/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
