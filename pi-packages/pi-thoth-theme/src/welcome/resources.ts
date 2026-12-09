import { open, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
  SourceInfo,
  ToolInfo,
} from '@earendil-works/pi-coding-agent';
import {
  VERSION as PI_VERSION,
  parseSessionEntries,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type { IconMode } from '../shared/config.ts';
import { icon } from '../shared/icons.ts';
import { formatAge } from './age.ts';

export interface WelcomeProvider {
  readonly name: string;
  readonly detail: string;
}

export interface WelcomeSession {
  readonly name: string;
  /** Keep the source title so live icon changes can reformat its ellipsis. */
  readonly fullName?: string;
  readonly timeAgo: string;
}

export interface WelcomeResourceCounts {
  readonly tools?: number | undefined;
  readonly skills?: number | undefined;
  readonly extensions?: number | undefined;
}

export interface WelcomeData {
  readonly version: string;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
  readonly resources: WelcomeResourceCounts;
  readonly providers: readonly WelcomeProvider[];
  readonly sessions: readonly WelcomeSession[];
}

export interface ResourceLoaderLike {
  getSkills?(): { skills: unknown[] };
  getExtensions?(): { extensions: unknown[] };
}

export interface StartupResourceOptions {
  sessionLister?: (cwd: string) => Promise<WelcomeSession[]>;
  skillCountLister?: (cwd: string) => number;
  extensionCountLister?: (cwd: string) => number;
  resourceLoader?: ResourceLoaderLike;
  iconMode?: IconMode;
}

function toolSourceLabel(sourceInfo: SourceInfo | undefined): string {
  if (!sourceInfo || typeof sourceInfo !== 'object') return 'core';
  const source = typeof sourceInfo.source === 'string' ? sourceInfo.source : '';
  if (source === 'builtin' || source === 'core') return 'core';
  if (source === 'sdk') return 'sdk';
  if (source.startsWith('npm:')) return source.slice('npm:'.length) || source;
  if (source.startsWith('git:')) return source.replace(/\.git(?:#.*)?$/i, '');
  const baseDir =
    typeof sourceInfo.baseDir === 'string' ? sourceInfo.baseDir : '';
  if (baseDir) {
    const parts = baseDir.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || 'extension';
  }
  const path = typeof sourceInfo.path === 'string' ? sourceInfo.path : '';
  if (path) {
    const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
    const last = parts[parts.length - 1] || 'extension';
    return last.replace(/\.(?:ts|js|mjs|cjs)$/i, '');
  }
  return source || 'extension';
}

function groupToolDetails(tools: readonly ToolInfo[]): WelcomeProvider[] {
  const groups = new Map<string, string[]>();
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string') continue;
    const name = tool.name.trim();
    if (!name) continue;
    const label = toolSourceLabel(tool.sourceInfo);
    let list = groups.get(label);
    if (!list) {
      list = [];
      groups.set(label, list);
    }
    list.push(name);
  }

  const result: WelcomeProvider[] = [];
  const sortedKeys = Array.from(groups.keys()).sort((a, b) => {
    if (a === 'core') return -1;
    if (b === 'core') return 1;
    return a.localeCompare(b);
  });

  for (const key of sortedKeys) {
    const toolNames = (groups.get(key) || []).sort();
    const sample = toolNames.slice(0, 3).join('  ');
    const remaining = toolNames.length > 3 ? `  +${toolNames.length - 3}` : '';
    result.push({
      name: key,
      detail: `${sample}${remaining}`,
    });
  }

  return result;
}

const SESSION_PREVIEW_BYTES = 64 * 1024;

async function readSessionTitle(
  path: string,
  size: number,
  cwd: string,
): Promise<string | undefined> {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, SESSION_PREVIEW_BYTES + 1));
    const { bytesRead } = await file.read(
      buffer,
      0,
      Math.min(size, SESSION_PREVIEW_BYTES),
      0,
    );
    const text = buffer.toString('utf8', 0, bytesRead);
    const [header, ...entries] = parseSessionEntries(
      bytesRead < size ? text.slice(0, text.lastIndexOf('\n') + 1) : text,
    ).filter(Boolean);
    if (
      header?.type !== 'session' ||
      typeof header.id !== 'string' ||
      !header.id ||
      typeof header.cwd !== 'string' ||
      !header.cwd ||
      cwdKey(header.cwd) !== cwd
    ) {
      return undefined;
    }

    // Read one byte before the suffix window so a line starting exactly at
    // the boundary is not discarded along with a partial first line.
    if (size > SESSION_PREVIEW_BYTES) {
      const { bytesRead: tailBytes } = await file.read(
        buffer,
        0,
        buffer.length,
        size - buffer.length,
      );
      const tail = buffer.toString('utf8', 0, tailBytes);
      const firstNewline = tail.indexOf('\n');
      if (firstNewline !== -1) {
        entries.push(...parseSessionEntries(tail.slice(firstNewline + 1)));
      }
    }

    // Prefer the latest visible name (including clears), then the earliest
    // user text, regardless of which preview window contains it.
    let name: string | undefined;
    let firstMessage = '';
    for (const entry of entries) {
      if (entry?.type === 'session_info') name = entry.name?.trim();
      if (firstMessage || entry?.type !== 'message') continue;
      if (entry.message?.role !== 'user') continue;
      const { content } = entry.message;
      if (typeof content === 'string') firstMessage = content;
      else if (Array.isArray(content)) {
        firstMessage = content
          .flatMap((block) => (block?.type === 'text' ? [block.text] : []))
          .join(' ');
      }
    }
    return (
      name || (firstMessage || '(no messages)').trim() || 'Untitled session'
    );
  } finally {
    await file.close();
  }
}

function cwdKey(cwd: string): string {
  const path = resolve(cwd);
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

export async function fetchRecentSessions(
  cwd: string,
  limit = 4,
  mode: IconMode = 'nerd',
): Promise<WelcomeSession[]> {
  if (limit <= 0) return [];
  try {
    // Pi exposes the directory via the manager, but not its path-only resolver.
    const manager = SessionManager.create(cwd);
    const dir = manager.getSessionDir();
    const project = cwdKey(manager.getCwd());
    const entries = await readdir(dir, { withFileTypes: true });
    const candidates = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
        .map(async (entry) => {
          const path = join(dir, entry.name);
          const stats = await stat(path).catch(() => undefined);
          return stats?.isFile() ? { path, stats } : undefined;
        }),
    );
    const sorted = candidates
      .filter((candidate) => candidate !== undefined)
      .sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);

    const out: WelcomeSession[] = [];
    for (const { path, stats } of sorted) {
      if (out.length >= limit) break;
      const rawTitle = await readSessionTitle(path, stats.size, project).catch(
        () => undefined,
      );
      if (rawTitle === undefined) continue;
      const cleanTitle = Array.from(rawTitle)
        .map((c) => {
          const code = c.charCodeAt(0);
          return code < 32 || code === 127 ? ' ' : c;
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      const title =
        cleanTitle.length > 45
          ? `${cleanTitle.slice(0, 44)}${icon('ellipsis', mode)}`
          : cleanTitle;
      const timeAgo = formatAge(stats.mtimeMs);
      out.push({
        name: title,
        timeAgo,
        ...(cleanTitle.length > 45 ? { fullName: cleanTitle } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function collectStartupResources(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  options?: StartupResourceOptions,
): Promise<WelcomeData> {
  let tools: ToolInfo[] = [];
  let toolsCount: number | undefined;

  if (typeof pi.getAllTools === 'function') {
    try {
      tools = pi.getAllTools() ?? [];
      toolsCount = tools.length;
    } catch {
      // ignore
    }
  } else if (typeof pi.getActiveTools === 'function') {
    try {
      const active = pi.getActiveTools() ?? [];
      toolsCount = active.length;
    } catch {
      // ignore
    }
  }

  const providers = groupToolDetails(tools);

  const loader: ResourceLoaderLike | undefined =
    options?.resourceLoader ??
    (ctx as unknown as { resourceLoader?: ResourceLoaderLike })
      ?.resourceLoader ??
    (pi as unknown as { resourceLoader?: ResourceLoaderLike })
      ?.resourceLoader ??
    (ctx as unknown as { session?: { resourceLoader?: ResourceLoaderLike } })
      ?.session?.resourceLoader;

  // 1. Loaded skills: live public source from options, resourceLoader, or pi.getCommands()
  let skillsCount: number | undefined;
  if (options?.skillCountLister) {
    skillsCount = options.skillCountLister(ctx.cwd);
  } else if (loader?.getSkills) {
    try {
      const skillsRes = loader.getSkills();
      if (skillsRes && Array.isArray(skillsRes.skills)) {
        skillsCount = skillsRes.skills.length;
      }
    } catch {
      // ignore
    }
  } else if (typeof pi.getCommands === 'function') {
    try {
      const commands = pi.getCommands();
      if (Array.isArray(commands)) {
        const skillCommands = commands.filter(
          (c) =>
            c?.source === 'skill' ||
            (typeof c?.name === 'string' && c.name.startsWith('skill:')),
        );
        skillsCount = skillCommands.length;
      }
    } catch {
      // ignore
    }
  }

  // 2. Loaded extensions: live public source from options or resourceLoader
  let extensionsCount: number | undefined;
  if (options?.extensionCountLister) {
    extensionsCount = options.extensionCountLister(ctx.cwd);
  } else if (loader?.getExtensions) {
    try {
      const extRes = loader.getExtensions();
      if (extRes && Array.isArray(extRes.extensions)) {
        extensionsCount = extRes.extensions.length;
      }
    } catch {
      // ignore
    }
  }

  let sessions: WelcomeSession[] = [];
  if (options?.sessionLister) {
    sessions = await options.sessionLister(ctx.cwd);
  } else {
    sessions = await fetchRecentSessions(ctx.cwd, 4, options?.iconMode);
  }

  const modelName = ctx.model?.name || ctx.model?.id;
  const provider = ctx.model?.provider;

  return {
    version: PI_VERSION,
    model: modelName,
    provider,
    resources: {
      tools: toolsCount,
      skills: skillsCount,
      extensions: extensionsCount,
    },
    providers,
    sessions,
  };
}
