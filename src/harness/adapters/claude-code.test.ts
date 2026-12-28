import { describe, expect, test } from 'vitest';
import {
  getAgentPackContract,
  getImplementationOwnershipInstructions,
} from '../core/agent-pack';
import type { HarnessArtifact } from '../types';
import {
  CLAUDE_CODE_CAPABILITIES,
  type ClaudeCodeRenderContext,
  claudeCodeAdapter,
  renderClaudeCodeRootInstructions,
} from './claude-code';

function render() {
  return claudeCodeAdapter.render({ projectRoot: process.cwd() });
}

function renderWithConfig(config: ClaudeCodeRenderContext) {
  return claudeCodeAdapter.render(config);
}

function artifact(
  artifacts: HarnessArtifact[],
  suffix: string,
): HarnessArtifact | undefined {
  return artifacts.find((entry) => entry.path.endsWith(suffix));
}

describe('Claude Code adapter v0.3', () => {
  test('renders canonical offered-delegation guidance', () => {
    const root = renderClaudeCodeRootInstructions();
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
    expect(root).toMatch(
      /Root: own intent, decisions, acceptance and synthesis/i,
    );
    expect(block).toMatch(
      /two or more independent parts worth several minutes each/i,
    );
    expect(block).toMatch(
      /root works directly by default on small, sequential or coupled work/i,
    );
  });
  test('reports enforcement gaps truthfully', () => {
    expect(claudeCodeAdapter.id).toBe('claude');
    expect(CLAUDE_CODE_CAPABILITIES).toMatchObject({
      agentDefinitions: 'supported',
      delegatedExecution: 'supported',
      parallelDelegation: 'supported',
      runtimeHooks: 'supported',
      mcpConfiguration: 'supported',
      skillPackaging: 'supported',
      rolePermissions: 'supported',
      parentContextInjection: 'supported',
      memoryGovernanceEnforcement: 'instruction-only',
    });
  });

  test('renders only Worker and Oracle plus the main-thread orchestrator', () => {
    const paths = render()
      .artifacts.filter((entry) => entry.kind === 'agent-config')
      .map((entry) => entry.path);

    expect(paths).toEqual([
      'agents/oracle.md',
      'agents/orchestrator.md',
      'agents/worker.md',
    ]);
  });

  test('uses specialist Claude model aliases', () => {
    const { artifacts } = render();
    const modelOf = (suffix: string) =>
      /^model:\s*(\S+)/m.exec(
        String(artifact(artifacts, suffix)?.content),
      )?.[1];

    expect(modelOf('agents/oracle.md')).toBe('opus');
    expect(modelOf('agents/worker.md')).toBe('sonnet');
  });

  test('renders proportional effort frontmatter with valid override precedence', () => {
    const defaults = render().artifacts;
    const effortOf = (artifacts: HarnessArtifact[], suffix: string) =>
      /^effort:\s*(\S+)/m.exec(
        String(artifact(artifacts, suffix)?.content),
      )?.[1];

    expect(effortOf(defaults, 'agents/worker.md')).toBe('medium');
    expect(effortOf(defaults, 'agents/oracle.md')).toBe('high');

    const overridden = renderWithConfig({
      projectRoot: process.cwd(),
      config: {
        agents: {
          oracle: { model: 'sonnet', variant: 'max' },
          worker: { variant: 'invalid' },
        },
      },
    }).artifacts;
    expect(effortOf(overridden, 'agents/oracle.md')).toBe('max');
    expect(artifact(overridden, 'agents/oracle.md')?.content).toContain(
      'model: sonnet',
    );
    expect(effortOf(overridden, 'agents/worker.md')).toBe('medium');
  });

  test('renders namespaced explicit selection and canonical routing descriptions', () => {
    const result = render();
    const root = renderClaudeCodeRootInstructions();
    expect(root).toContain('subagent_type');
    expect(new Set(root.match(/thoth-agents:[\w-]+/g))).toEqual(
      new Set(['thoth-agents:oracle', 'thoth-agents:worker']),
    );
    for (const name of ['oracle', 'worker']) {
      const content = String(
        artifact(result.artifacts, `agents/${name}.md`)?.content,
      );
      expect(content).toContain(`name: ${name}\n`);
      expect(content).toContain('Do not delegate further');
      expect(content, name).toContain('Use when:');
      expect(content, name).toContain('Do not use when:');
      expect(content, name).toContain('Escalate when:');
    }
  });

  test('renders native root coordinator instructions with namespaced roles', () => {
    const instructions = renderClaudeCodeRootInstructions();

    expect(instructions.length).toBeLessThanOrEqual(9_600);
    expect(instructions).toContain('Root:');
    expect(instructions).toContain('<implementation-ownership>');
    expect(instructions).toMatch(
      /two or more independent parts worth several minutes each/i,
    );
    expect(instructions).not.toMatch(/Direct micro-action/i);
    expect(instructions).not.toMatch(/Artifact-backed implement follows/i);
    expect(instructions).toContain('.thoth/changes/<id>.md');
    expect(instructions).toContain('Agent');
    expect(instructions).toContain('AskUserQuestion');
    expect(instructions).toContain('TodoWrite');
    expect(instructions).toContain('thoth-sdd');
    expect(instructions).toContain('thoth-agents:oracle');
    expect(instructions).toContain('Mandatory final verification:');
    expect(instructions).toContain('small: focused root checks');
    expect(instructions).not.toContain('delegate-first');
    expect(instructions).not.toContain('requirements-interview');
    expect(instructions).not.toContain('<phase-protocols>');
  });

  test('renders Claude-native fresh and continuation lifecycle guidance', () => {
    const instructions = renderClaudeCodeRootInstructions();

    expect(instructions).toContain('a normal `Agent` invocation');
    expect(instructions).toContain('`SendMessage` to the prior agent ID');
    expect(instructions).toContain('do not use `fork` for independent work');
    expect(instructions).not.toContain('collaboration.followup_task');
    expect(instructions).not.toContain('task_id');
    expect(instructions).not.toContain('fork_turns');
  });

  test('restricts child delegation and distinguishes tool denial from behavioral limits', () => {
    const { artifacts } = render();
    const worker = String(artifact(artifacts, 'agents/worker.md')?.content);
    const oracle = String(artifact(artifacts, 'agents/oracle.md')?.content);
    expect(worker).toContain(
      'bounded design, implementation, testing and verification',
    );
    expect(worker).not.toContain('Research only: no workspace mutation');
    expect(artifact(artifacts, 'agents/explorer.md')).toBeUndefined();
    expect(worker).toMatch(/^disallowedTools: Agent$/m);
    expect(oracle).toContain('Mode: read-only');
    expect(oracle).toContain('Do not mutate the workspace');
    expect(oracle).toContain(
      'disallowedTools: "Write, Edit, NotebookEdit, Agent"',
    );
    expect(oracle).not.toContain('all other inherited tools');
    expect(oracle).toContain('mutating shell commands or MCP calls');
    expect(renderClaudeCodeRootInstructions()).toContain('not a sandbox');
  });

  test('binds hand-back verdicts to the assigned agent and fails closed without a validator', () => {
    const root = renderClaudeCodeRootInstructions();
    expect(root).toContain('match `agent` to Agent `agentId`');
    expect(root).toContain('background without hand-back) compact fallback');
    expect(root).toContain(
      '`validate-result.mjs` on unchanged result; no validator ⇒ blocked',
    );
  });

  test('activates the orchestrator as the main thread', () => {
    const { artifacts } = render();
    const orchestrator = String(
      artifact(artifacts, 'agents/orchestrator.md')?.content,
    );
    const settings = JSON.parse(
      String(artifact(artifacts, 'settings.json')?.content),
    ) as { agent?: string };

    expect(orchestrator).not.toMatch(/^(?:tools|disallowedTools|effort):/m);
    expect(orchestrator).toContain('model: inherit');
    expect(settings.agent).toBe('orchestrator');
  });

  test('references custom Claude-only hooks without default hook discovery', () => {
    const { artifacts } = render();
    const manifest = JSON.parse(
      String(artifact(artifacts, '.claude-plugin/plugin.json')?.content),
    );
    expect(manifest.hooks).toBe('./claude-hooks/hooks.json');
    const hooks = JSON.parse(
      String(artifact(artifacts, 'claude-hooks/hooks.json')?.content),
    );
    expect(hooks).toEqual({
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: `node "\${CLAUDE_PLUGIN_ROOT}/thoth-hooks/gate-verdict.mjs"`,
                timeout: 10,
              },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: 'Agent',
            hooks: [
              {
                type: 'command',
                command: `node "\${CLAUDE_PLUGIN_ROOT}/thoth-hooks/gate-verdict.mjs"`,
                timeout: 10,
              },
            ],
          },
        ],
      },
    });
    expect(artifacts.some((entry) => entry.path === 'hooks/hooks.json')).toBe(
      false,
    );
    const configured = renderWithConfig({
      projectRoot: process.cwd(),
      config: { agents: { oracle: { model: 'sonnet' } } },
    }).artifacts;
    expect(artifact(configured, 'claude-hooks/hooks.json')?.content).toBe(
      artifact(artifacts, 'claude-hooks/hooks.json')?.content,
    );
  });

  test('bundles unrelated MCP servers but no memory provider', () => {
    const { artifacts } = render();
    const mcp = JSON.parse(
      String(artifact(artifacts, '.mcp.json')?.content),
    ) as {
      mcpServers: Record<string, unknown>;
    };

    expect(mcp.mcpServers.context7).toBeDefined();
    expect(mcp.mcpServers.grep_app).toBeDefined();
    expect(mcp.mcpServers.exa).toBeDefined();
    expect(mcp.mcpServers.thoth_mem).toBeUndefined();
  });
});
