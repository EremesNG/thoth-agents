import { describe, expect, test } from 'vitest';
import { piAdapter } from '../adapters/pi';
import {
  getPiSpecialistDefaultTools,
  PI_ROOT_END,
  PI_ROOT_START,
} from './pi-agent';

describe('Pi agent writer', () => {
  test('includes minimal memory reads for all specialists and codemode only for research', () => {
    const roles = ['explorer', 'oracle', 'designer', 'worker'] as const;
    expect(
      roles.map((role) => [role, getPiSpecialistDefaultTools(role)]),
    ).toEqual([
      [
        'explorer',
        [
          'read',
          'bash',
          'grep',
          'find',
          'ls',
          'mem_recall',
          'mem_get',
          'thoth_mem__mem_recall',
          'thoth_mem__mem_get',
          'codemode',
          'mcp__context7',
          'mcp',
          'web_search',
          'fetch_content',
          'get_search_content',
          'source_check',
        ],
      ],
      [
        'oracle',
        [
          'read',
          'bash',
          'grep',
          'find',
          'ls',
          'mem_recall',
          'mem_get',
          'thoth_mem__mem_recall',
          'thoth_mem__mem_get',
        ],
      ],
      [
        'designer',
        [
          'read',
          'bash',
          'edit',
          'write',
          'grep',
          'find',
          'ls',
          'mem_recall',
          'mem_get',
          'thoth_mem__mem_recall',
          'thoth_mem__mem_get',
        ],
      ],
      [
        'worker',
        [
          'read',
          'bash',
          'edit',
          'write',
          'grep',
          'find',
          'ls',
          'mem_recall',
          'mem_get',
          'thoth_mem__mem_recall',
          'thoth_mem__mem_get',
        ],
      ],
    ]);
  });

  test('renders one ambient root block and exactly five owned specialists deterministically', () => {
    const first = piAdapter.render({ projectRoot: process.cwd() });
    const second = piAdapter.render({ projectRoot: process.cwd() });
    expect(second.artifacts).toEqual(first.artifacts);
    expect(
      first.artifacts.some((artifact) => artifact.path === 'APPEND_SYSTEM.md'),
    ).toBe(false);
    const agents = first.artifacts.filter(
      (artifact) => artifact.kind === 'agent-config',
    );
    expect(agents.map((artifact) => artifact.path)).toEqual([
      'agents/thoth-explorer.md',
      'agents/thoth-oracle.md',
      'agents/thoth-designer.md',
      'agents/thoth-worker.md',
    ]);
    expect(
      agents.some((artifact) => artifact.path.includes('orchestrator')),
    ).toBe(false);
    const expectedTools: Record<string, string> = {
      'agents/thoth-explorer.md':
        'read, bash, grep, find, ls, mem_recall, mem_get, thoth_mem__mem_recall, thoth_mem__mem_get, codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check',
      'agents/thoth-oracle.md':
        'read, bash, grep, find, ls, mem_recall, mem_get, thoth_mem__mem_recall, thoth_mem__mem_get',
      'agents/thoth-designer.md':
        'read, bash, edit, write, grep, find, ls, mem_recall, mem_get, thoth_mem__mem_recall, thoth_mem__mem_get',
      'agents/thoth-worker.md':
        'read, bash, edit, write, grep, find, ls, mem_recall, mem_get, thoth_mem__mem_recall, thoth_mem__mem_get',
    };
    for (const artifact of agents) {
      expect(artifact.content).toContain('managed-by: thoth-agents');
      expect(artifact.content.match(/^tools: (.+)$/m)?.[1]).toBe(
        JSON.stringify(expectedTools[artifact.path]),
      );
      expect(artifact.content.match(/^disallowed_tools: (.+)$/m)?.[1]).toBe(
        artifact.path === 'agents/thoth-oracle.md'
          ? '"ask_orchestrator"'
          : undefined,
      );
      expect(artifact.content).toMatch(
        /^effort: "(?:low|medium|high|xhigh|max)"$/m,
      );
      expect(artifact.content).not.toMatch(/^skills:/m);
      expect(artifact.content).not.toMatch(/^subagent_mode:/m);
      expect(artifact.content).not.toMatch(
        /^(?:thinking|async|defaultContext|maxSubagentDepth):/m,
      );
      expect(artifact.content).toContain(
        `name: ${artifact.path.slice('agents/'.length, -'.md'.length)}`,
      );
    }
    const explorer = agents.find(
      (artifact) => artifact.path === 'agents/thoth-explorer.md',
    );
    expect(explorer?.content).toContain('provider is loaded');
    expect(explorer?.content).not.toContain('tool allowlist');
    for (const artifact of agents.filter(
      (artifact) => artifact.path !== 'agents/thoth-explorer.md',
    )) {
      expect(artifact.content).not.toContain('\nasync: true\n');
    }
    expect(
      first.artifacts.some((artifact) =>
        String(artifact.content).includes(PI_ROOT_START),
      ),
    ).toBe(false);
    expect(
      first.artifacts.some((artifact) =>
        String(artifact.content).includes(PI_ROOT_END),
      ),
    ).toBe(false);
  });
});
