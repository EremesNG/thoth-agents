import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  getPackageDir,
  parseFrontmatter as parseYamlFrontmatter,
} from '@earendil-works/pi-coding-agent';
import { writeSubagentsDebugLog } from './debug.js';
import {
  type ModelFamilyInstructions,
  OVERLAY_FAMILIES,
} from './model-family.js';
import type {
  ModelRef,
  SubagentDefinition,
  SubagentDefinitionScope,
  SubagentIsolation,
  SubagentMode,
  SubagentSessionResources,
  SubagentsConfig,
  SubagentToolOverlay,
  ThinkingEffort,
} from './types.js';

const DEFAULT_TOOLS = [
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  'mem_recall',
  'mem_get',
];
export const OPENAI_FAST_PACKAGE = '@thoth-agents/pi-openai-fast';
export const DEFAULT_LIFECYCLE_PASSTHROUGH = [
  '@thoth-agents/pi-claude-bridge',
  '@thoth-agents/pi-antigravity-bridge',
  '@thoth-agents/pi-junie-bridge',
  '@thoth-agents/pi-background-tasks',
  OPENAI_FAST_PACKAGE,
  '@thoth-agents/pi-image-gen',
];
const DEFAULT_MAX_CONCURRENCY = 5;
export const DEFAULT_ISOLATION: SubagentIsolation = 'process';
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_TIMEOUT_WARNING_MS = 180000;
export const DEFAULT_MAX_TOTAL_TIMEOUT_MS = 3600000;
export const DEFAULT_MAX_TIMEOUT_EXTENSIONS = 3;
const DEFAULT_STALL_TIMEOUT_MS = 4 * 60 * 1000;
export const DEFAULT_MCP_DISCOVERY_TIMEOUT_MS = 15_000;
export const DEFAULT_TOOL_STALL_TIMEOUT_MS = 900000;
export const DEFAULT_STALL_SUSPEND_MAX_MS = 15 * 60 * 1000;
export const DEFAULT_ASK_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_BACKGROUND_HANDOFF_SHORTCUT = 'ctrl+h';
const DEFAULT_HISTORY_PANEL_SHORTCUT = 'ctrl+,';
export const DEFAULT_HISTORY_DETAIL_RETENTION_DAYS = 14;
const DEFAULT_DETAIL_CANCEL_SHORTCUT = 'x';
const DEFAULT_RENDER_DEBUG_LOG_PATH = path.join(
  os.tmpdir(),
  'pi-subagents-render.jsonl',
);
function sanitizeTools(tools: string[]): string[] {
  return tools.map(String).filter((tool) => !tool.startsWith('subagent_'));
}

interface ParsedFrontmatter {
  data: Record<string, any>;
  body: string;
  issues: string[];
}

const AMBIGUOUS_TOOLS_ISSUE =
  'choose either comma-separated inline tools or a multiline YAML tools list, not both';

function parseInlineTools(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

const DISALLOWED_TOOLS_ISSUE =
  'disallowed_tools must be a comma-separated string or YAML list of exact tool names (no globs or nested values)';
const UNSUPPORTED_YAML_ISSUE =
  'agent frontmatter does not support YAML anchors, aliases, merge keys or tags';

// Use the aliased host's package root, not native resolution relative to this
// extension, so npm installs without a sibling SDK still use Pi's YAML parser.
const yaml = (() => {
  try {
    return createRequire(path.join(getPackageDir(), 'package.json'))(
      'yaml',
    ) as typeof import('yaml');
  } catch {
    // Bundled hosts may not expose dependencies on disk. Fail closed only for
    // definitions with frontmatter, without preventing the extension loading.
    return undefined;
  }
})();

function parseDisallowedTools(value: unknown): string[] | undefined {
  if (value === undefined || value === '') return [];
  const names = typeof value === 'string' ? value.split(',') : value;
  if (
    !Array.isArray(names) ||
    names.some(
      (name) =>
        typeof name !== 'string' || !/^[a-zA-Z0-9_.:-]+$/.test(name.trim()),
    )
  )
    return undefined;
  return [...new Set(names.map((name: string) => name.trim()))];
}

function parseYamlMapping(raw: string): Record<string, unknown> {
  if (!yaml)
    throw new Error(
      'YAML frontmatter validation is unavailable: could not load the host Pi YAML parser; definitions with frontmatter are disabled',
    );
  const document = yaml.parseDocument(raw);
  // Inspect all keys and values before conversion can resolve aliases or tags.
  yaml.visit(document, (_key, node) => {
    if (
      yaml.isAlias(node) ||
      (yaml.isNode(node) && (node.anchor || node.tag)) ||
      (yaml.isPair(node) && yaml.isScalar(node.key) && node.key.value === '<<')
    )
      throw new Error(UNSUPPORTED_YAML_ISSUE);
  });
  if (document.errors.length) throw document.errors[0];
  if (!yaml.isMap(document.contents))
    throw new Error('Expected a YAML mapping');
  const { frontmatter: data, body } = parseYamlFrontmatter(`---\n${raw}\n---`);
  // Retain the SDK's delimiter rules, but never accept its truncated parse.
  if (body) throw new Error('Expected the entire YAML frontmatter');
  if (!isPlainObject(data)) throw new Error('Expected a YAML mapping');
  const denials = document.get('disallowed_tools', true);
  if (yaml.isScalar(denials) && denials.value === null && denials.source === '')
    data.disallowed_tools = [];
  return data;
}

function validateDefinitionFrontmatter(
  data: Record<string, unknown>,
): string[] {
  const issues: string[] = [];
  for (const field of [
    'name',
    'description',
    'effort',
    'thinking_level',
    'thinkingLevel',
  ]) {
    if (Object.hasOwn(data, field) && typeof data[field] !== 'string')
      issues.push(`${field} must be a YAML string`);
  }
  if (
    Object.hasOwn(data, 'model') &&
    typeof data.model !== 'string' &&
    !(
      isPlainObject(data.model) &&
      typeof data.model.provider === 'string' &&
      typeof data.model.id === 'string'
    )
  )
    issues.push(
      'model must be a string or a mapping with string provider and id',
    );
  if (Object.hasOwn(data, 'tools')) {
    if (
      typeof data.tools !== 'string' &&
      !(
        Array.isArray(data.tools) &&
        data.tools.every((tool) => typeof tool === 'string')
      )
    )
      issues.push(
        'tools must be a comma-separated string or YAML list of strings',
      );
    else if (
      typeof data.tools === 'string' &&
      parseInlineTools(data.tools).some((tool) => /\s/.test(tool))
    )
      issues.push(AMBIGUOUS_TOOLS_ISSUE);
  }
  if (
    Object.hasOwn(data, 'skills') &&
    !(
      Array.isArray(data.skills) &&
      data.skills.every(
        (skill) => typeof skill === 'string' && skill.trim().length > 0,
      )
    )
  )
    issues.push(
      'skills must be a YAML list of non-empty names or glob patterns',
    );
  return issues;
}

function parseFrontmatterWithIssues(text: string): ParsedFrontmatter {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!normalized.startsWith('---'))
    return { data: {}, body: text, issues: [] };
  if (!/^---[^\S\n]*(?:#[^\n]*)?(?:\n|$)/.test(normalized))
    return {
      data: {},
      body: text,
      issues: [
        'invalid YAML frontmatter opening; use --- followed only by whitespace or a comment',
      ],
    };
  const closing = /\n---[^\S\n]*(?:#[^\n]*)?(?=\n|$)/.exec(normalized);
  if (!closing)
    return {
      data: {},
      body: text,
      issues: ['unterminated YAML frontmatter; close it with ---'],
    };
  // Use the SDK's exact YAML slice: skipping the opening line can hide fields.
  const raw = normalized.slice(4, closing.index);
  const body = normalized
    .slice(closing.index + closing[0].length)
    .replace(/^\n/, '');
  try {
    const data = parseYamlMapping(raw);
    const issues = validateDefinitionFrontmatter(data);
    if (typeof data.tools === 'string')
      data.tools = parseInlineTools(data.tools);
    return { data, body, issues };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      data: {},
      body,
      issues: [
        yaml
          ? `YAML frontmatter must parse as a mapping with unique keys: ${message}. For a wildcard, quote it: tools: "*"; for values containing ": ", quote the value (e.g. description: "worker: x")`
          : message,
      ],
    };
  }
}

export function parseFrontmatter(text: string): {
  data: Record<string, any>;
  body: string;
} {
  const { data, body } = parseFrontmatterWithIssues(text);
  return { data, body };
}

function agentDir(): string {
  return (
    process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent')
  );
}

function subagentsConfigPath(dir = agentDir()): string {
  return path.join(dir, 'subagents.json');
}

function readJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function positiveNumber(value: any, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveInteger(value: any, fallback: number): number {
  return Math.max(1, Math.floor(positiveNumber(value, fallback)));
}

export function parseModel(value: any): ModelRef | undefined {
  if (!value || value === 'default') return undefined;
  if (typeof value === 'string') {
    const separator = value.indexOf('/');
    if (separator === -1) return undefined;
    const provider = value.slice(0, separator).trim();
    const id = value.slice(separator + 1).trim();
    return provider && id ? { provider, id } : undefined;
  }
  if (
    isPlainObject(value) &&
    typeof value.provider === 'string' &&
    typeof value.id === 'string'
  ) {
    const provider = value.provider.trim();
    const id = value.id.trim();
    return provider && id ? { provider, id } : undefined;
  }
  return undefined;
}

/**
 * Parses an ordered fallback model list from a YAML/JSON array (or a
 * comma-separated string). Invalid entries are dropped, duplicates removed.
 * Returns undefined when no valid model remains.
 */
export function parseModelList(value: unknown): ModelRef[] | undefined {
  const items =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : [];
  const seen = new Set<string>();
  const models: ModelRef[] = [];
  for (const item of items) {
    const model = parseModel(item);
    if (!model) continue;
    const key = `${model.provider}/${model.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    models.push(model);
  }
  return models.length > 0 ? models : undefined;
}

const THINKING_EFFORTS = new Set([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

export function parseEffort(value: any): ThinkingEffort | undefined {
  if (!value || value === 'default') return undefined;
  const effort = String(value).trim().toLowerCase();
  return THINKING_EFFORTS.has(effort) ? (effort as ThinkingEffort) : undefined;
}

function parseIsolation(value: unknown): SubagentIsolation {
  if (value === 'process' || value === 'inline') return value;
  if (value !== undefined)
    console.warn(
      'subagents: isolation must be "process" or "inline"; using the default.',
    );
  return DEFAULT_ISOLATION;
}

function parseSessionResources(value: any): SubagentSessionResources {
  const resources = String(value ?? 'lean')
    .trim()
    .toLowerCase();
  return resources === 'full' ? 'full' : 'lean';
}

function parseLifecyclePassthrough(value: unknown): string[] {
  if (value === undefined) return [...DEFAULT_LIFECYCLE_PASSTHROUGH];
  if (!Array.isArray(value)) {
    console.warn(
      'subagents: lifecycle_passthrough must be an array of package names; ignored.',
    );
    return [];
  }
  const names = value.filter(
    (name): name is string => typeof name === 'string',
  );
  if (names.length !== value.length)
    console.warn(
      'subagents: non-string lifecycle_passthrough entries ignored.',
    );
  if (names.includes('thoth-agents'))
    console.warn(
      'subagents: lifecycle_passthrough cannot include thoth-agents (adaptive-root prompt injector); ignored.',
    );
  return names.filter((name) => name !== 'thoth-agents');
}

function parseCtrlShortcut(value: any, fallback: string): string {
  const shortcut = String(value ?? fallback)
    .trim()
    .toLowerCase();
  return /^(?:ctrl\+(?:[a-z]|,)|ctrl\+shift\+[a-z])$/.test(shortcut)
    ? shortcut
    : fallback;
}

const SHORTCUT_MODIFIERS = new Set(['ctrl', 'shift', 'alt', 'super']);
const SHORTCUT_KEYS = new Set([
  'escape',
  'esc',
  'enter',
  'return',
  'tab',
  'space',
  'backspace',
  'delete',
  'insert',
  'clear',
  'home',
  'end',
  'pageup',
  'pagedown',
  'up',
  'down',
  'left',
  'right',
  '`',
  '-',
  '=',
  '[',
  ']',
  '\\',
  ';',
  "'",
  ',',
  '.',
  '/',
  '!',
  '@',
  '#',
  '$',
  '%',
  '^',
  '&',
  '*',
  '(',
  ')',
  '_',
  '+',
  '|',
  '~',
  '{',
  '}',
  ':',
  '<',
  '>',
  '?',
]);

function parseModifiedShortcut(value: any, fallback: string): string {
  const shortcut = String(value ?? fallback)
    .trim()
    .toLowerCase();
  const parts = shortcut.split('+');
  if (parts.length < 2) return fallback;
  const key = parts.at(-1) ?? '';
  const modifiers = parts.slice(0, -1);
  const hasValidModifiers =
    modifiers.length > 0 &&
    modifiers.every((modifier) => SHORTCUT_MODIFIERS.has(modifier));
  const hasValidKey =
    /^[a-z0-9]$/.test(key) ||
    /^f(?:[1-9]|1[0-2])$/.test(key) ||
    SHORTCUT_KEYS.has(key);
  return hasValidModifiers && hasValidKey ? shortcut : fallback;
}

function parseDetailShortcut(value: any): string {
  const shortcut = String(value ?? DEFAULT_DETAIL_CANCEL_SHORTCUT)
    .trim()
    .toLowerCase();
  if (/^[a-z]$/.test(shortcut)) return shortcut;
  return /^(?:ctrl\+(?:[a-z]|,)|ctrl\+shift\+[a-z])$/.test(shortcut)
    ? shortcut
    : DEFAULT_DETAIL_CANCEL_SHORTCUT;
}

function parseBackgroundHandoffShortcut(value: any): string {
  return parseCtrlShortcut(value, DEFAULT_BACKGROUND_HANDOFF_SHORTCUT);
}

function parseBoolean(value: any, fallback = false): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseRenderDebugPartial(value: unknown): {
  enabled?: boolean;
  path?: string;
} {
  if (!isPlainObject(value)) return {};
  const partial: { enabled?: boolean; path?: string } = {};
  if (value.enabled === true) partial.enabled = true;
  else if (value.enabled === false) partial.enabled = false;
  if (typeof value.path === 'string' && value.path.trim())
    partial.path = value.path.trim();
  return partial;
}

function parseRenderDebugConfig(
  globalRaw: Record<string, unknown>,
  projectRaw: Record<string, unknown>,
): SubagentsConfig['render_debug'] {
  const globalPartial = parseRenderDebugPartial(
    globalRaw.render_debug ?? globalRaw.renderDebug,
  );
  const projectPartial = parseRenderDebugPartial(
    projectRaw.render_debug ?? projectRaw.renderDebug,
  );
  const merged = { ...globalPartial, ...projectPartial };
  if (merged.enabled !== true) return undefined;
  return { enabled: true, path: merged.path ?? DEFAULT_RENDER_DEBUG_LOG_PATH };
}

export function readSubagentsConfig(cwd: string): SubagentsConfig {
  const globalRaw = readJson(subagentsConfigPath());
  const projectRaw = readJson(path.join(cwd, '.pi', 'subagents.json'));
  const raw = { ...globalRaw, ...projectRaw };
  const timeoutMs = positiveInteger(raw.timeout_ms, DEFAULT_TIMEOUT_MS);
  const stallTimeoutMs = positiveInteger(
    raw.stall_timeout_ms,
    DEFAULT_STALL_TIMEOUT_MS,
  );
  const warningMs = positiveInteger(
    raw.timeout_warning_ms,
    DEFAULT_TIMEOUT_WARNING_MS,
  );
  return {
    timeout_warning_ms: warningMs < timeoutMs ? warningMs : 0,
    max_total_timeout_ms: Math.max(
      timeoutMs,
      positiveInteger(raw.max_total_timeout_ms, DEFAULT_MAX_TOTAL_TIMEOUT_MS),
    ),
    max_timeout_extensions: positiveInteger(
      raw.max_timeout_extensions,
      DEFAULT_MAX_TIMEOUT_EXTENSIONS,
    ),
    default_model: parseModel(raw.default_model),
    default_fallback_models: parseModelList(raw.default_fallback_models),
    default_effort: parseEffort(
      raw.default_effort ?? raw.default_thinking_level ?? raw.thinkingLevel,
    ),
    timeout_ms: positiveInteger(raw.timeout_ms, DEFAULT_TIMEOUT_MS),
    stall_timeout_ms: stallTimeoutMs,
    mcp_discovery_timeout_ms: positiveInteger(
      raw.mcp_discovery_timeout_ms,
      DEFAULT_MCP_DISCOVERY_TIMEOUT_MS,
    ),
    tool_stall_timeout_ms: Math.max(
      stallTimeoutMs,
      positiveInteger(raw.tool_stall_timeout_ms, DEFAULT_TOOL_STALL_TIMEOUT_MS),
    ),
    stall_suspend_max_ms: positiveInteger(
      raw.stall_suspend_max_ms,
      DEFAULT_STALL_SUSPEND_MAX_MS,
    ),
    max_concurrency: positiveInteger(
      raw.max_concurrency,
      DEFAULT_MAX_CONCURRENCY,
    ),
    default_tools: sanitizeTools(
      Array.isArray(raw.default_tools)
        ? raw.default_tools.map(String)
        : DEFAULT_TOOLS,
    ),
    isolation: parseIsolation(raw.isolation),
    session_resources: parseSessionResources(
      raw.session_resources ?? raw.sessionResources,
    ),
    lean_skills: typeof raw.lean_skills === 'boolean' ? raw.lean_skills : true,
    lifecycle_passthrough: parseLifecyclePassthrough(raw.lifecycle_passthrough),
    background_handoff_shortcut: parseBackgroundHandoffShortcut(
      raw.background_handoff_shortcut ?? raw.backgroundHandoffShortcut,
    ),
    history_detail_retention_days:
      typeof raw.history_detail_retention_days === 'number' &&
      Number.isFinite(raw.history_detail_retention_days) &&
      raw.history_detail_retention_days >= 0
        ? raw.history_detail_retention_days
        : DEFAULT_HISTORY_DETAIL_RETENTION_DAYS,
    history_panel_shortcut: parseModifiedShortcut(
      raw.history_panel_shortcut ?? raw.historyPanelShortcut,
      DEFAULT_HISTORY_PANEL_SHORTCUT,
    ),
    detail_cancel_shortcut: parseDetailShortcut(
      raw.detail_cancel_shortcut ?? raw.detailCancelShortcut,
    ),
    enable_ask_orchestrator: parseBoolean(raw.enable_ask_orchestrator, true),
    enable_notify_orchestrator: parseBoolean(
      raw.enable_notify_orchestrator,
      true,
    ),
    ask_timeout_ms:
      Number.isInteger(raw.ask_timeout_ms) && raw.ask_timeout_ms > 0
        ? raw.ask_timeout_ms
        : DEFAULT_ASK_TIMEOUT_MS,
    enable_continue: parseBoolean(
      raw.enable_continue ?? raw.enableContinue,
      false,
    ),
    debug: parseBoolean(raw.debug, false),
    render_debug: parseRenderDebugConfig(globalRaw, projectRaw),
  };
}

export function resolveEffectiveSubagentMode(input: {
  invocationMode?: SubagentMode;
}): SubagentMode {
  return input.invocationMode ?? 'background';
}

interface BlockedSubagentDefinition {
  name: string;
  filePath: string;
  issues: string[];
}

export function loadSubagentsFromDir(
  dir: string,
  scope: SubagentDefinitionScope,
  onBlocked?: (blocked: BlockedSubagentDefinition) => void,
): SubagentDefinition[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .flatMap((file) => {
      const filePath = path.join(dir, file);
      const name = path.basename(file, '.md').trim().toLowerCase();
      let text: string;
      try {
        text = fs.readFileSync(filePath, 'utf8');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onBlocked?.({
          name,
          filePath,
          issues: [`could not read definition: ${message}`],
        });
        return [];
      }
      const { data, body, issues } = parseFrontmatterWithIssues(text);
      if (
        typeof data.name === 'string' &&
        data.name.trim().toLowerCase() !== name
      )
        issues.push(
          `name must match the filename identity "${name}"; rename the file to ${data.name.trim()}.md or change name to "${name}"`,
        );
      if (issues.length > 0) {
        onBlocked?.({ name, filePath, issues });
        return [];
      }
      const disallowedTools = parseDisallowedTools(data.disallowed_tools);
      if (!disallowedTools) {
        onBlocked?.({ name, filePath, issues: [DISALLOWED_TOOLS_ISSUE] });
        return [];
      }
      const modelFamilyInstructions: ModelFamilyInstructions = {};
      for (const family of OVERLAY_FAMILIES) {
        const text = data[`model_family_${family}`];
        if (typeof text === 'string') modelFamilyInstructions[family] = text;
      }
      const description = String(data.description || `${name} subagent`).trim();
      const tools = sanitizeTools(
        Array.isArray(data.tools) ? data.tools.map(String) : [],
      );
      return [
        {
          name,
          description,
          filePath,
          instructions: body.trim(),
          ...(Object.keys(modelFamilyInstructions).length
            ? { modelFamilyInstructions }
            : {}),
          model: parseModel(data.model),
          fallback_models: parseModelList(data.fallback_models),
          effort: parseEffort(
            data.effort ?? data.thinking_level ?? data.thinkingLevel,
          ),
          tools,
          disallowed_tools: disallowedTools,
          skills: Array.isArray(data.skills)
            ? data.skills.map((skill: string) => skill.trim())
            : undefined,
          scope,
        },
      ];
    });
}

export function agentsDirSources(cwd: string): Array<{
  scope: 'global' | 'project';
  kind: 'agents' | 'subagents';
  dir: string;
}> {
  const globalAgentDir = agentDir();
  return [
    {
      scope: 'global',
      kind: 'agents',
      dir: path.join(globalAgentDir, 'agents'),
    },
    {
      scope: 'global',
      kind: 'subagents',
      dir: path.join(globalAgentDir, 'subagents'),
    },
    { scope: 'project', kind: 'agents', dir: path.join(cwd, '.pi', 'agents') },
    {
      scope: 'project',
      kind: 'subagents',
      dir: path.join(cwd, '.pi', 'subagents'),
    },
  ];
}

function blockedSubagentWarning(blocked: BlockedSubagentDefinition): string {
  return `Subagent "${blocked.name}" in ${blocked.filePath} has invalid frontmatter: ${blocked.issues.join('; ')}. The subagent was not loaded.`;
}

export function subagentSourceWarnings(cwd: string): string[] {
  const warnings: string[] = [];
  const onBlocked = (blocked: BlockedSubagentDefinition) =>
    warnings.push(blockedSubagentWarning(blocked));
  for (const scope of ['global', 'project'] as const) {
    const sources = agentsDirSources(cwd).filter(
      (source) => source.scope === scope,
    );
    const agentsSource = sources.find((source) => source.kind === 'agents')!;
    const subagentsSource = sources.find(
      (source) => source.kind === 'subagents',
    )!;
    const agents = loadSubagentsFromDir(
      agentsSource.dir,
      agentsSource.scope,
      onBlocked,
    );
    const subagents = loadSubagentsFromDir(
      subagentsSource.dir,
      subagentsSource.scope,
      onBlocked,
    );
    const subagentNames = new Map(
      subagents.map((definition) => [definition.name, definition]),
    );
    for (const agent of agents) {
      const subagent = subagentNames.get(agent.name);
      if (!subagent) continue;
      warnings.push(
        `Duplicate subagent name "${agent.name}" found in ${scope} agents and subagents directories; using subagents definition (${subagent.filePath}).`,
      );
    }
  }
  return warnings;
}

export function parseToolOverlay(
  value: unknown,
  onInvalid?: (message: string) => void,
): SubagentToolOverlay | undefined {
  if (!isPlainObject(value)) {
    onInvalid?.('expected an object with optional add/remove arrays');
    return undefined;
  }
  const parsePatterns = (key: 'add' | 'remove'): string[] => {
    if (!Object.hasOwn(value, key)) return [];
    const entries = value[key];
    if (!Array.isArray(entries)) {
      onInvalid?.(`${key} must be an array`);
      return [];
    }
    return entries.filter((entry): entry is string => {
      if (
        typeof entry === 'string' &&
        entry.trim() &&
        entry.trim() !== '@active'
      )
        return true;
      onInvalid?.(`${key} contains an invalid tool pattern`);
      return false;
    });
  };
  return { add: parsePatterns('add'), remove: parsePatterns('remove') };
}

export function readProjectToolOverlays(
  cwd: string,
): Record<string, SubagentToolOverlay> {
  const raw = readJson(path.join(cwd, '.pi', 'subagents.json'));
  const overlays: Record<string, SubagentToolOverlay> = Object.create(null);
  const diagnostic = (field: string, message: string) =>
    writeSubagentsDebugLog(cwd, 'tool-overlay', { field, message });
  if (!isPlainObject(raw) || !Object.hasOwn(raw, 'agents')) return overlays;
  if (!isPlainObject(raw.agents)) {
    diagnostic('agents', 'expected an object');
    return overlays;
  }
  for (const [name, agent] of Object.entries(raw.agents)) {
    if (!isPlainObject(agent)) {
      diagnostic(`agents.${name}`, 'expected an object');
      continue;
    }
    if (!Object.hasOwn(agent, 'tools')) continue;
    const overlay = parseToolOverlay(agent.tools, (message) =>
      diagnostic(`agents.${name}.tools`, message),
    );
    if (overlay) overlays[name] = overlay;
  }
  return overlays;
}

export function loadSubagents(cwd: string): SubagentDefinition[] {
  const { default_tools: defaultTools } = readSubagentsConfig(cwd);
  const overlays = readProjectToolOverlays(cwd);
  const byName = new Map<string, SubagentDefinition>();
  for (const source of agentsDirSources(cwd)) {
    const blockedNames = new Set<string>();
    const definitions = loadSubagentsFromDir(
      source.dir,
      source.scope,
      (blocked) => blockedNames.add(blocked.name),
    );
    for (const agent of definitions) {
      if (!agent.tools.length) agent.tools = [...defaultTools];
      if (overlays[agent.name]) agent.toolOverlay = overlays[agent.name];
      if (!blockedNames.has(agent.name)) byName.set(agent.name, agent);
    }
    for (const name of blockedNames) byName.delete(name);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getSubagent(
  cwd: string,
  name: string,
): SubagentDefinition | undefined {
  return loadSubagents(cwd).find((a) => a.name === name.toLowerCase());
}
