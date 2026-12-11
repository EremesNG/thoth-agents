import { describe, expect, test } from 'vitest';
import { getAgentConfigs } from '../../agents';
import { type PluginConfig, SUBAGENT_NAMES } from '../../config';
import {
  getAgentPackContract,
  getImplementationOwnershipInstructions,
} from '../core/agent-pack';
import { opencodeAdapter, renderOpenCodeAgentConfigs } from './opencode';

describe('OpenCode harness adapter v0.3', () => {
  test('renders canonical offered-delegation guidance', () => {
    const root = String(
      renderOpenCodeAgentConfigs().orchestrator?.prompt ?? '',
    );
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    const block =
      root.match(
        /<implementation-ownership>\n([\s\S]*?)\n<\/implementation-ownership>/,
      )?.[1] ?? '';
    expect(block).toBe(
      getImplementationOwnershipInstructions(ownership)
        .map((instruction) => `- ${instruction}`)
        .join('\n'),
    );
    expect(root).toMatch(/Root:.*work directly.*delegate when/i);
    expect(block).toContain('Delegate when worthwhile:');
    expect(block).toMatch(/quick lookup or known small edit.*directly/i);
  });
  test('renders the canonical five-role roster without adaptation drift', () => {
    const rendered = renderOpenCodeAgentConfigs();

    expect(Object.keys(rendered)).toEqual(['orchestrator', ...SUBAGENT_NAMES]);
    expect(rendered).toEqual(getAgentConfigs());
  });

  test('preserves canonical overrides for the focused specialist roster', () => {
    const config: PluginConfig = {
      agents: {
        orchestrator: { model: 'test/orchestrator', temperature: 0.2 },
        worker: { model: 'test/worker', steps: 12 },
      },
    };
    const rendered = renderOpenCodeAgentConfigs(config);

    expect(rendered).toEqual(getAgentConfigs(config));
    expect(rendered.orchestrator.mode).toBe('primary');
    expect(rendered.worker.mode).toBe('subagent');
    expect(rendered.worker.model).toBe('test/worker');
  });

  test('keeps proportional classification and independent review in native wording', () => {
    const configs = renderOpenCodeAgentConfigs();
    const root = configs.orchestrator.prompt ?? '';
    const oracle = configs.oracle.prompt ?? '';

    expect(root).toContain('Root:');
    expect(root).toContain('.thoth/changes/<id>.md');
    expect(root).toContain(
      '`thoth-sdd`: phase/`templates/change.md`/validator',
    );
    expect(root).toContain(
      'read-only subagent agent:"oracle" judges only R-n risks',
    );
    expect(root).toContain('small uses focused root verification');
    expect(root).not.toMatch(/@sdd-(?:specify|plan|tasks)/);
    expect(root).toContain('`subagent`');
    expect(root).not.toMatch(/task_status|task_id|subagent_type|@oracle/);
    expect(root).toContain('`question`');
    expect(root).not.toContain('collaboration.spawn_agent');
    expect(root).not.toContain('requirements-interview');

    expect(oracle).toContain('matching bundled thoth-sdd guidance');
    expect(oracle).toContain('Never implement, persist, or self-review');
    expect(oracle).toContain('Do not mutate the workspace');
  });

  test('renders OpenCode-native fresh and continuation lifecycle guidance', () => {
    const root = renderOpenCodeAgentConfigs().orchestrator.prompt ?? '';

    expect(root).toContain('agent, description, prompt; omit sessionID');
    expect(root).toContain(
      'Use sessionID only to continue/clarify the same assignment, including while running',
    );
    expect(root).toContain('background:true');
    expect(root).toContain('No status tool; never poll/sleep.');
    expect(root).not.toContain('collaboration.followup_task');
    expect(root).not.toContain('SendMessage');
    expect(root).not.toContain('fork_turns');
  });

  test('reports the first-class OpenCode capability surface', () => {
    expect(opencodeAdapter.id).toBe('opencode');
    expect(opencodeAdapter.capabilities).toMatchObject({
      agentDefinitions: 'supported',
      delegatedExecution: 'supported',
      parallelDelegation: 'supported',
      rolePermissions: 'supported',
    });

    const result = opencodeAdapter.render({ projectRoot: process.cwd() });
    expect(result.harness).toBe('opencode');
    expect(result.diagnostics).toEqual([]);
    expect(result.artifacts).toEqual([
      expect.objectContaining({
        harness: 'opencode',
        kind: 'agent-config',
        path: 'opencode.agent.config.json',
      }),
    ]);
  });

  test('does not embed provider-owned memory protocol', () => {
    const content = String(
      opencodeAdapter.render({ projectRoot: process.cwd() }).artifacts[0]
        ?.content,
    );

    expect(content).toContain('installed `thoth-mem` skill');
    expect(content).toContain('do not invent provider mechanics');
    expect(content).not.toMatch(
      /mem_(?:save|recall|get|context|project|session)\s*\(/,
    );
    expect(content).not.toContain('sdd/{change}/{artifact}');
  });
});
