import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from 'yaml';
import { loadSubagentsFromDir } from '../../../pi-packages/pi-subagents/src/config';
import { appendModelFamilyInstructions } from '../../../pi-packages/pi-subagents/src/model-family';
import {
  OVERLAY_FAMILIES,
  renderModelFamilyOverlay,
} from '../../agents/model-family';
import { piAdapter } from '../adapters/pi';
import {
  getPiSpecialistDefaultTools,
  PI_ROOT_END,
  PI_ROOT_START,
} from './pi-agent';

describe('Pi agent writer', () => {
  test('capable and legacy pi-subagents readers share one materialized definition safely', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-family-reader-'));
    try {
      for (const artifact of piAdapter
        .render({ projectRoot: process.cwd() })
        .artifacts.filter((entry) => entry.kind === 'agent-config'))
        writeFileSync(
          join(dir, artifact.path.split('/').pop() ?? ''),
          String(artifact.content),
        );
      const definitions = loadSubagentsFromDir(dir, 'global');
      expect(definitions.map(({ name }) => name)).toEqual([
        'thoth-designer',
        'thoth-explorer',
        'thoth-oracle',
        'thoth-worker',
      ]);
      for (const definition of definitions) {
        // Legacy readers send only the body: no overlay at all.
        expect(definition.instructions).not.toContain('<model-profile');
        const overlays = definition.modelFamilyInstructions ?? {};
        for (const [modelId, family] of [
          ['claude-opus-5-5-high', 'claude'],
          ['gpt-6-luna', 'openai'],
          ['gemini-3.1-pro', 'gemini'],
        ] as const) {
          const sent = appendModelFamilyInstructions(
            definition.instructions,
            overlays,
            modelId,
          );
          expect(sent.match(/<model-profile /g)).toHaveLength(1);
          expect(sent.endsWith(renderModelFamilyOverlay(family))).toBe(true);
        }
        expect(
          appendModelFamilyInstructions(
            definition.instructions,
            overlays,
            'gemma-4-31b-it',
          ),
        ).toBe(definition.instructions);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('carries every family overlay only in optional frontmatter fields', () => {
    const agents = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.filter((artifact) => artifact.kind === 'agent-config');
    for (const artifact of agents) {
      const content = String(artifact.content);
      const header = /^---\n([\s\S]*?)\n---\n/.exec(content);
      expect(header).not.toBeNull();
      const fields = parseDocument(header?.[1] ?? '').toJSON();
      for (const family of OVERLAY_FAMILIES)
        expect(fields[`model_family_${family}`]).toBe(
          renderModelFamilyOverlay(family),
        );
      expect(content.slice(header?.[0].length)).not.toContain('<model-profile');
    }
  });

  test('includes minimal memory reads for all specialists, research only for Explorer and writing only for Worker and Designer', () => {
    expect(getPiSpecialistDefaultTools('designer')).toEqual(
      getPiSpecialistDefaultTools('worker'),
    );
    const roles = ['explorer', 'oracle', 'worker'] as const;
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
          'thoth_mem__mem_recall',
          'thoth_mem__mem_get',
        ],
      ],
    ]);
  });

  test('renders one ambient root block and exactly four owned specialists deterministically', () => {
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
      'agents/thoth-designer.md',
      'agents/thoth-oracle.md',
      'agents/thoth-worker.md',
    ]);
    expect(
      agents.some((artifact) => artifact.path.includes('orchestrator')),
    ).toBe(false);
    const expectedTools: Record<string, string> = {
      'agents/thoth-explorer.md':
        'read, bash, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get, codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check',
      'agents/thoth-oracle.md':
        'read, bash, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get',
      'agents/thoth-designer.md':
        'read, bash, edit, write, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get',
      'agents/thoth-worker.md':
        'read, bash, edit, write, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get',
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
    expect(
      agents.find((artifact) => artifact.path === 'agents/thoth-worker.md')
        ?.content,
    ).not.toContain('provider is loaded');
    for (const artifact of agents.filter(
      (artifact) => artifact.path !== 'agents/thoth-worker.md',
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
