import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  getAgentPackContract,
  getImplementationOwnershipInstructions,
} from '../core/agent-pack';
import type { HarnessArtifact } from '../types';
import {
  CODEX_CAPABILITIES,
  codexAdapter,
  renderCodexRootInstructions,
  renderLegacyCodexAgentArtifacts,
} from './codex';

function render() {
  return codexAdapter.render({
    projectRoot: process.cwd(),
  });
}

function artifact(
  artifacts: HarnessArtifact[],
  suffix: string,
): HarnessArtifact | undefined {
  return artifacts.find((entry) => entry.path.endsWith(suffix));
}

function agentContent(name: string): string {
  return String(
    artifact(render().artifacts, `codex-hooks/payloads/${name}.md`)?.content,
  );
}

describe('Codex adapter v0.3', () => {
  test('renders canonical offered-delegation guidance', () => {
    const root = renderCodexRootInstructions();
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
    expect(block).toMatch(/root works directly by default/i);
  });
  test('reports Codex capabilities and instruction-level boundaries', () => {
    expect(codexAdapter.id).toBe('codex');
    expect(CODEX_CAPABILITIES).toMatchObject({
      agentDefinitions: 'instruction-only',
      delegatedExecution: 'conditional',
      parallelDelegation: 'conditional',
      rolePermissions: 'instruction-only',
      parentContextInjection: 'instruction-only',
      memoryGovernanceEnforcement: 'instruction-only',
    });
  });

  test('only emits plugin assets, never host configuration or role TOMLs', () => {
    for (const { path } of render().artifacts) {
      expect(path).toMatch(/^\.codex-plugin\//);
      expect(path).not.toMatch(/\.toml$|AGENTS\.md$/);
    }
    expect(
      render()
        .diagnostics.map((d) => d.message)
        .join(' '),
    ).toMatch(/untrusted.*root.*unavailable/i);
  });

  test('prefers listed thoth-* custom agents with native fallbacks', () => {
    const root = renderCodexRootInstructions();
    expect(root).toContain(
      'listed `thoth-explorer`/`explorer`, else read-only default child (inherits write access)',
    );
    for (const role of ['oracle', 'worker'])
      expect(root).toContain(`listed \`thoth-${role}\`, else default child:`);
    // Custom or default, every child gets the full packaged role assignment.
    expect(root).toMatch(
      /Worker\/Oracle children \(custom or default\) get codex-hooks\/payloads\/\{worker\|oracle\}\.md, scope and absolute skill paths/,
    );
    expect(root).toContain('(instructions, not sandbox)');
    expect(root).toContain('Before gates: follow thoth-sdd “Codex review”.');
  });

  test('renders a compact Codex root coordinator', () => {
    const root = renderCodexRootInstructions();

    // Raised from 9,600 for the file-edit rule (user-approved) and to 9,750
    // for thoth-* custom-agent routing (codex-agent-skill), 2026-12-17.
    expect(root.length).toBeLessThanOrEqual(9_750);
    expect(root).toContain('Root:');
    expect(root).toMatch(
      /two or more independent parts worth several minutes each/i,
    );
    expect(root).toContain('<implementation-ownership>');
    expect(root).toMatch(
      /spawn subagents for independent parts, discovery handoffs and required gates/i,
    );
    expect(root).not.toMatch(/Direct micro-action/i);
    expect(root).not.toMatch(/Artifact-backed implement follows/i);
    expect(root).toContain('.thoth/changes/<id>.md');
    expect(root).toContain('collaboration.spawn_agent');
    expect(root).toContain('request_user_input');
    expect(root).toContain('thoth-sdd');
    expect(root).toContain('Mandatory final verification:');
    expect(root).toMatch(/Before gates: follow thoth-sdd “Codex review”/);
    expect(root).toContain('small: focused root checks');
    expect(root).toContain('oracle');
    expect(root).not.toContain('delegate-first');
    expect(root).not.toContain('requirements-interview');
    expect(root).not.toContain('task_status');
    expect(root).not.toContain('<phase-protocols>');
  });

  test('renders Codex-native fresh and continuation lifecycle guidance', () => {
    const root = renderCodexRootInstructions();

    expect(root).toContain(
      '`collaboration.spawn_agent` with `fork_turns: "none"`',
    );
    expect(root).toContain(
      '`collaboration.followup_task` for the existing agent',
    );
    expect(root).toContain('fork_context: false');
    expect(root).not.toContain('task_id');
    expect(root).not.toContain('SendMessage');
  });

  test('requires generic messages and fails closed on missing tools or identity', () => {
    const root = renderCodexRootInstructions();
    for (const rule of [
      /default child/,
      /children \(custom or default\) get codex-hooks\/payloads/,
      /codex-hooks\/payloads/,
      /Oracle.*no edits.*mutating commands.*delegation.*self-approval/,
      /not sandbox/,
      /no exec/i,
      /missing.*block/i,
      /terminal.*sender/,
      /mailbox.*insufficient/i,
    ])
      expect.soft(root).toMatch(rule);
    expect(root).not.toMatch(/agent_type|TOML|SubagentStart/);
  });

  test('passes explicit model and effort preferences to root without forcing defaults', () => {
    const root = renderCodexRootInstructions({
      agents: {
        oracle: { model: [{ id: 'openai/custom', variant: 'high' }] },
        worker: { variant: 'low' },
      },
    });
    expect(root).toContain('oracle: {"model":"openai/custom","effort":"high"}');
    expect(root).toContain('worker: {"effort":"low"}');
    expect(root).toMatch(/report unsupported.*model\/effort/i);
    expect(renderCodexRootInstructions()).not.toContain('"model":');
    expect(
      renderCodexRootInstructions({ agents: { worker: { model: 'inherit' } } }),
    ).not.toContain('"model":');
  });

  test('renders child-facing role contracts for every specialist', () => {
    for (const name of ['oracle', 'worker']) {
      const content = agentContent(name);
      // Routing ("Use when") is root-facing and lives in the root directory.
      expect(content, name).not.toContain('Use when:');
      expect(content, name).toContain('Do not use when:');
      expect(content, name).toContain('Escalate when:');
      expect(content, name).toContain('Verification:');
    }
  });

  test('supplies behavioral limits, not a sandbox claim', () => {
    expect(agentContent('oracle')).toMatch(
      /Do not edit files, run mutating commands, delegate, or approve your own work/,
    );
    expect(agentContent('worker')).toContain('authorized writes');
    for (const name of ['oracle', 'worker'])
      expect(agentContent(name)).not.toMatch(/TOML|sandbox_mode/);
  });

  test('does not bundle a memory provider MCP', () => {
    const content = render()
      .artifacts.filter((entry) => entry.kind === 'mcp-config')
      .map((entry) => String(entry.content))
      .join('\n');

    expect(content).toContain('context7');
    expect(content).toContain('grep_app');
    expect(content).not.toContain('thoth_mem');
  });

  test('packages stable Codex-only hooks with canonical root and authoritative role payloads', () => {
    const result = render();
    const content = (path: string) =>
      String(artifact(result.artifacts, path)?.content);
    const hooks = JSON.parse(content('codex-hooks/hooks.json')).hooks;
    const command = `node -e "require(require('path').join(process.env.PLUGIN_ROOT,'codex-hooks','context.cjs'))"`;
    const handler = {
      type: 'command',
      command,
      commandWindows: command,
      timeout: 10,
      additionalContextLimit: 0,
    };
    expect(hooks.SessionStart).toEqual([
      { matcher: '^(startup|resume|clear|compact)$', hooks: [handler] },
    ]);
    expect(hooks.SubagentStart).toBeUndefined();
    const gateCommand = `node -e "import(require('url').pathToFileURL(require('path').join(process.env.PLUGIN_ROOT,'thoth-hooks','gate-verdict.mjs')).href)"`;
    expect(hooks.PostToolUse).toEqual([
      {
        matcher: '^(multi_agent_v1)?wait_agent$',
        hooks: [
          { ...handler, command: gateCommand, commandWindows: gateCommand },
        ],
      },
    ]);
    for (const name of ['worker', 'oracle']) {
      const payload = content(`codex-hooks/payloads/${name}.md`);
      expect(payload).toContain(`You are ${name}.`);
      expect(payload).toContain('supersede any inherited orchestrator context');
    }
    const root = content('codex-hooks/payloads/root.md');
    expect(root).toBe(
      renderCodexRootInstructions()
        .replace(/^<!-- thoth-agents:codex-root:start -->\n/, '')
        .replace(/\n<!-- thoth-agents:codex-root:end -->\n$/, ''),
    );
    expect(root.length).toBeLessThanOrEqual(9_650);
    for (const rule of [
      'v1 `wait_agent` with enabled/trusted hooks',
      '`agent` is a status-map key, not provenance',
      'V2 `FINAL_ANSWER` has no hook/verdict; use fallback.',
      '`validate-result.mjs` on unchanged result',
    ])
      expect(root).toContain(rule);
    expect(root).not.toContain('<!-- thoth-agents:codex-root:');
    const configured = codexAdapter.render({
      projectRoot: process.cwd(),
      config: { agents: { oracle: { model: 'openai/gpt-5.4' } } },
    });
    expect(content('codex-hooks/hooks.json')).toBe(
      String(artifact(configured.artifacts, 'codex-hooks/hooks.json')?.content),
    );
    expect(result.diagnostics).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'codex.hooks.event.unsupported' }),
      ]),
    );
  });

  test('declares the thoth-owned bundled skill directory', () => {
    const result = render();
    const manifest = JSON.parse(
      String(artifact(result.artifacts, '.codex-plugin/plugin.json')?.content),
    ) as Record<string, unknown>;

    expect(manifest.skills).toBe('./codex-skills/');
    expect(
      result.artifacts.some(
        (entry) => entry.path === '.codex-plugin/codex-skills/',
      ),
    ).toBe(false);
  });
});

// Captured before AC-4: full 0.7.0 artifacts must not follow current prompt edits.
test('retains exact 0.7.0 full TOMLs for ownership matching of active roles', () => {
  expect(
    createHash('sha256')
      .update(JSON.stringify(renderLegacyCodexAgentArtifacts()))
      .digest('hex'),
  ).toBe('f8c7f7a75c3b57d125007d7a5330672b275a2a943ad5f9c82a7090b84fcc8c8b');
});
