import { fileURLToPath } from 'node:url';
import { renderConfiguredRolePrompt } from '../../agents/configured-role-prompt';
import { CODEX_PROMPT_DIALECT } from '../../agents/prompt-dialects';
import {
  DEFAULT_MODELS,
  getAgentOverride,
  getPrimaryModelId,
  type PluginConfig,
} from '../../config';
import { CONTEXT7_MCP_URL } from '../../mcp/context7';
import { exa } from '../../mcp/exa';
import { GREP_APP_MCP_URL } from '../../mcp/grep-app';
import type { McpConfig } from '../../mcp/types';
import { renderCodexHookScript } from '../codex-hook-script';
import {
  type AgentRoleContract,
  getShippedAgentRoles,
} from '../core/agent-pack';
import { memoryGovernanceDiagnostics } from '../core/memory-governance';
import {
  findRootPackageJsonPath,
  readPackageJsonVersion,
} from '../core/package-version';
import type {
  HarnessAdapter,
  HarnessArtifact,
  HarnessCapabilities,
  HarnessDiagnostic,
  HarnessRenderContext,
  HarnessRenderResult,
} from '../types';
import { renderCodexPluginPackage } from '../writers/codex-plugin-package';
import { LEGACY_CODEX_AGENT_ARTIFACTS } from './codex-legacy-agents';
import {
  codexSurfaceDiagnostic,
  getCodexSurfaceRecords,
} from './codex-surfaces';

export interface CodexRenderContext extends HarnessRenderContext {
  config?: PluginConfig;
  packageRoot?: string;
}

function readRootPackageVersion(context: HarnessRenderContext): string {
  const packageJsonPath = findRootPackageJsonPath([
    ...(hasCodexPackageRoot(context) ? [context.packageRoot] : []),
    context.projectRoot,
    process.cwd(),
    fileURLToPath(new URL('.', import.meta.url)),
  ]);
  return readPackageJsonVersion(packageJsonPath);
}

function createCodexPluginPackageManifest(context: HarnessRenderContext): {
  name: string;
  version: string;
  description: string;
} {
  return {
    name: 'thoth-agents',
    version: readRootPackageVersion(context),
    description:
      'Work skills, MCP and native task guidance. Automatic root instructions require trusted SessionStart hooks and Node.',
  };
}

function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function codexMcpConfig(config: McpConfig): Record<string, unknown> {
  if ('url' in config) {
    return { url: config.url };
  }

  const [command = '', ...args] = config.command;

  return {
    command,
    ...(args.length > 0 ? { args } : {}),
    ...(config.environment && Object.keys(config.environment).length > 0
      ? { env: config.environment }
      : {}),
  };
}

function createCodexBuiltinMcpServers(): Record<string, unknown> {
  return {
    exa: codexMcpConfig(exa),
    context7: { url: CONTEXT7_MCP_URL },
    grep_app: { url: GREP_APP_MCP_URL },
  };
}

function createCodexBuiltinMcpJsonConfig(): Record<string, unknown> {
  return {
    mcpServers: createCodexBuiltinMcpServers(),
  };
}

const CODEX_ROOT_START = '<!-- thoth-agents:codex-root:start -->';
const CODEX_ROOT_END = '<!-- thoth-agents:codex-root:end -->';

export const CODEX_CAPABILITIES: HarnessCapabilities =
  CODEX_PROMPT_DIALECT.capabilities.capabilities;

function codexRuntimeGuidance(config?: PluginConfig): string {
  const preferences = getShippedAgentRoles('codex').flatMap(({ name }) => {
    if (name === 'orchestrator') return [];
    const override = getAgentOverride(config, name);
    const primary = getPrimaryModelId(override?.model);
    const model = primary === 'inherit' ? undefined : primary;
    const first = Array.isArray(override?.model)
      ? override.model[0]
      : undefined;
    const effort =
      (typeof first === 'object' ? first.variant : undefined) ??
      override?.variant;
    return model || effort
      ? [`- ${name}: ${JSON.stringify({ model, effort })}`]
      : [];
  });
  return [
    '<codex-runtime>',
    '- Call native tools directly as root. Omit `autoResolutionMs` for `request_user_input`.',
    '- Worker/Oracle default children get role instructions from plugin codex-hooks/payloads/{worker|oracle}.md, scope and absolute skill paths. Worker: authorized writes. Oracle: no edits, mutating commands, delegation or self-approval (instructions, not sandbox). Reject Oracle writes; preserve stronger controls.',
    '- Match terminal results to spawn: v1 `completed` status key = thread ID or native one-to-one mapped path; v2 native `FINAL_ANSWER` sender = returned task path. Mailbox activity alone is insufficient.',
    '- Missing tools, required isolation, payload or verified terminal sender: report and block affected delegation. No exec fallback. Apply explicit native overrides; report unsupported model/effort.',
    ...preferences,
    '- Before gates: follow thoth-sdd “Codex review”.',
    '</codex-runtime>',
  ].join('\n');
}

function roleInstructions(
  role: AgentRoleContract,
  config?: PluginConfig,
): string {
  const model =
    getAgentOverride(config, role.name)?.model ?? DEFAULT_MODELS[role.name];
  return [
    renderConfiguredRolePrompt({
      role: role.name,
      dialect: CODEX_PROMPT_DIALECT,
      config,
      model,
    }),
    role.name === 'oracle'
      ? 'Do not edit files, run mutating commands, delegate, or approve your own work. Report conflicts and any mutation to root.'
      : 'Limit work to authorized writes. For discovery only, make no edits and return evidence, gaps and uncertainty.',
    'Permissions are inherited; these instructions do not enforce a sandbox. Preserve stronger restrictions.',
  ].join('\n\n');
}

function codexRootPayload(config?: PluginConfig): string {
  const rootOverride = getAgentOverride(config, 'orchestrator');
  const rootPrompt = renderConfiguredRolePrompt({
    role: 'orchestrator',
    dialect: CODEX_PROMPT_DIALECT,
    config,
    model: rootOverride?.model ?? DEFAULT_MODELS.orchestrator,
  });

  return [rootPrompt, codexRuntimeGuidance(config)].join('\n');
}

export function renderCodexRootInstructions(config?: PluginConfig): string {
  return [CODEX_ROOT_START, codexRootPayload(config), CODEX_ROOT_END, ''].join(
    '\n',
  );
}

function codexHookPackage(config?: PluginConfig) {
  const roles = getShippedAgentRoles('codex').filter(
    (role) => role.name !== 'orchestrator',
  );
  const command = `node -e "require(require('path').join(process.env.PLUGIN_ROOT,'codex-hooks','context.cjs'))"`;
  const gateCommand = `node -e "import(require('url').pathToFileURL(require('path').join(process.env.PLUGIN_ROOT,'thoth-hooks','gate-verdict.mjs')).href)"`;
  const handler = {
    type: 'command',
    command,
    commandWindows: command,
    timeout: 10,
    additionalContextLimit: 0,
  };
  return {
    asset: {
      surfaceId: 'plugin-hooks-json',
      manifestField: 'hooks',
      path: '.codex-plugin/codex-hooks/hooks.json',
      hookDefinitions: [
        {
          event: 'SessionStart',
          matcher: '^(startup|resume|clear|compact)$',
          handler,
          outputFields: ['additionalContext'],
        },
        {
          event: 'PostToolUse',
          matcher: '^(multi_agent_v1)?wait_agent$',
          handler: {
            ...handler,
            command: gateCommand,
            commandWindows: gateCommand,
          },
          outputFields: ['additionalContext'],
        },
      ],
    },
    files: [
      {
        path: '.codex-plugin/codex-hooks/context.cjs',
        content: renderCodexHookScript(),
      },
      {
        path: '.codex-plugin/codex-hooks/payloads/root.md',
        content: codexRootPayload(config),
      },
      ...roles.map((role) => ({
        path: `.codex-plugin/codex-hooks/payloads/${role.name}.md`,
        content: `These are the authoritative ${role.name} instructions; they supersede any inherited orchestrator context.\n\n${roleInstructions(role, config)}`,
      })),
    ],
  };
}

function hasCodexConfig(
  context: HarnessRenderContext,
): context is CodexRenderContext {
  return 'config' in context;
}

function hasCodexPackageRoot(
  context: HarnessRenderContext,
): context is CodexRenderContext & { packageRoot: string } {
  return (
    'packageRoot' in context &&
    typeof context.packageRoot === 'string' &&
    context.packageRoot.length > 0
  );
}

// @migration-sunset 2027-03-17 codex-frozen-agents
/** @internal Exact pre-hook rendering, retained only for ownership attribution. */
export function renderLegacyCodexAgentArtifacts(): HarnessArtifact[] {
  return LEGACY_CODEX_AGENT_ARTIFACTS.map((artifact) => ({ ...artifact }));
}

function capabilityDiagnostics({
  includeHooks,
}: {
  includeHooks: boolean;
}): HarnessDiagnostic[] {
  const surfaceDiagnostics = getCodexSurfaceRecords()
    .filter(
      (surface) =>
        surface.status !== 'validated' &&
        (includeHooks || surface.target !== 'hook-config'),
    )
    .map(codexSurfaceDiagnostic);

  const governanceDiagnostics = memoryGovernanceDiagnostics({
    harness: 'codex',
    permissionControls: CODEX_CAPABILITIES.rolePermissions,
    parentContextInjection: CODEX_CAPABILITIES.parentContextInjection,
    memoryWriteControls: CODEX_CAPABILITIES.memoryGovernanceEnforcement,
  });

  return [...surfaceDiagnostics, ...governanceDiagnostics];
}

function hookReadinessDiagnostics(): HarnessDiagnostic[] {
  return [
    {
      severity: 'warning',
      code: 'codex.hooks.plugin_trust.required',
      message:
        'Disabled, unsupported or untrusted plugin hooks or missing Node make automatic root delivery and v1 verdicts unavailable. Native child tools and model/effort controls depend on the host.',
      harness: 'codex',
      surface: 'plugin-hooks-bundle',
      fallback: 'diagnostic-only',
    },
  ];
}

export const codexAdapter: HarnessAdapter = {
  id: 'codex',
  displayName: 'Codex',
  capabilities: CODEX_CAPABILITIES,
  render(context: HarnessRenderContext): HarnessRenderResult {
    const config = hasCodexConfig(context) ? context.config : undefined;
    const hooks = codexHookPackage(config);
    const pluginPackage = renderCodexPluginPackage({
      hookFiles: hooks.files,
      manifest: createCodexPluginPackageManifest(context),
      assets: [
        hooks.asset,
        {
          surfaceId: 'plugin-skills-directory',
          manifestField: 'skills',
          path: '.codex-plugin/codex-skills/',
          description:
            'Codex plugin-bundled skill directory: shared Thoth skills plus Codex-only skills.',
        },
        {
          surfaceId: 'plugin-mcp-json',
          manifestField: 'mcpServers',
          path: '.codex-plugin/codex.mcp.json',
          description: 'Codex plugin-bundled MCP server definitions.',
          content: stableJson(createCodexBuiltinMcpJsonConfig()),
        },
      ],
    });
    const hasPackagedHooks = pluginPackage.artifacts.some(
      (artifact) => artifact.kind === 'hook-config',
    );

    return {
      harness: 'codex',
      artifacts: pluginPackage.artifacts,
      diagnostics: [
        ...pluginPackage.diagnostics,
        ...(hasPackagedHooks ? hookReadinessDiagnostics() : []),
        ...capabilityDiagnostics({ includeHooks: hasPackagedHooks }),
      ],
    };
  },
};
