import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  EARLIER_TOOL_NAMES,
  hasToolGlob,
  matchesToolPattern,
  matchesToolRemoval,
} from '../tool-patterns.js';

export const MCP_ADAPTER_PACKAGE = 'pi-mcp-adapter';
const MCP_PREFIX = 'mcp__';
const STATUS_EVENT = 'pi-mcp-adapter/status/v1';

type EventBus = Pick<
  import('@earendil-works/pi-coding-agent').EventBus,
  'emit' | 'on'
>;
interface Protocol {
  connect(server: string): Promise<unknown>;
  dispose(): void;
}
interface ServerStatus {
  name: string;
  status: string;
  blockedReason?: string;
}

export function isMcpSelector(pattern: string): boolean {
  return pattern.startsWith(MCP_PREFIX);
}

/** Consume the namespace prefix with a glob, retaining the remaining suffixes. */
function inNamespace(pattern: string, prefix: string): string[] {
  let offsets = new Set([0]);
  const skipStars = (positions: Set<number>) => {
    for (const index of positions) {
      if (pattern[index] === '*') positions.add(index + 1);
    }
    return positions;
  };
  for (const ch of prefix) {
    const next = new Set<number>();
    for (const index of skipStars(offsets)) {
      if (pattern[index] === '*') next.add(index);
      else if (pattern[index] === ch) next.add(index + 1);
    }
    offsets = next;
  }
  return [...offsets].map((index) => prefix + pattern.slice(index));
}

export function mcpToolExclusions(
  overlayRemovals: readonly string[],
): string[] {
  return [
    ...new Set(
      overlayRemovals.flatMap((pattern) => [
        ...inNamespace(pattern, MCP_PREFIX),
        ...Object.keys(EARLIER_TOOL_NAMES).filter(
          (name) =>
            isMcpSelector(name) &&
            !matchesToolPattern(name, pattern) &&
            matchesToolRemoval(name, pattern),
        ),
      ]),
    ),
  ];
}

export function isExcludedSelector(
  selector: string,
  exclusions: readonly string[],
): boolean {
  return exclusions.some(
    (pattern) =>
      pattern === selector ||
      pattern === `${MCP_PREFIX}*` ||
      (!hasToolGlob(selector) && matchesToolPattern(selector, pattern)),
  );
}

export function probeMcpProtocol(events: EventBus): Protocol | undefined {
  const request = {
    version: 1,
    definition: {
      namespace: 'thoth-subagents',
      requests: [],
      streams: [],
      notifications: [],
    },
    result: undefined as Protocol | undefined,
    error: undefined as unknown,
  };
  try {
    events.emit('pi-mcp-adapter:protocol:v1', request);
    if (
      !request.error &&
      typeof request.result?.connect === 'function' &&
      typeof request.result.dispose === 'function'
    )
      return request.result;
  } catch {
    // Older adapters (and unrelated subscribers) must not break legacy dispatch.
  }
  return undefined;
}

async function configuredNamespaces(adapterPath: string, cwd: string) {
  // Use the installed adapter's config merge and name encoder. These exports
  // are read-only discovery inputs; only the running adapter may admit servers.
  const require = createRequire(adapterPath);
  const [config, types] = await Promise.all([
    import(pathToFileURL(require.resolve('pi-mcp-adapter/config')).href),
    import(pathToFileURL(require.resolve('pi-mcp-adapter/types')).href),
  ]);
  // The public JS subpath is separate from the TS extension factory. Apply
  // the same Pi mcp.json translation for this synchronous read only.
  const previous = config.isPiMcpConfigEnabled();
  config.setPiMcpConfigEnabled(true);
  try {
    const settings = config.loadMcpConfig(undefined, cwd);
    return Object.entries(settings.mcpServers).map(([name, definition]) => {
      const proxy: string = `${MCP_PREFIX}${types.formatServerNamespace(name)}`;
      const direct: string = types.getServerPrefix(
        name,
        types.resolveToolPrefix(definition, settings.settings?.toolPrefix),
      );
      return {
        name,
        proxy,
        prefixes: [
          `${proxy}__`,
          ...(isMcpSelector(direct) ? [`${direct}_`] : []),
        ],
      };
    });
  } finally {
    config.setPiMcpConfigEnabled(previous);
  }
}

export async function discoverMcpTools(input: {
  events: EventBus;
  protocol: Protocol;
  adapterPath: string;
  cwd: string;
  selectors: readonly string[];
  timeoutMs: number;
  start: () => Promise<void>;
  expire: () => void;
  diagnostic: (message: string) => void;
}): Promise<(selector: string) => string | undefined> {
  const { selectors, events, protocol } = input;
  const snapshots = new Map<string, ServerStatus>();
  const targets = new Map<string, string[]>();
  const ambiguous = new Map<string, string[]>();
  const pending = new Set<string>();
  const failed = new Set<string>();
  const waiters = new Map<string, () => void>();
  let timedOut = false;
  const unsubscribe = events.on(STATUS_EVENT, (data) => {
    const snapshot = data as
      | { version?: number; servers?: ServerStatus[] }
      | undefined;
    if (snapshot?.version !== 1 || !Array.isArray(snapshot.servers)) return;
    for (const entry of snapshot.servers) {
      snapshots.set(entry.name, entry);
      if (entry.status === 'connected') waiters.get(entry.name)?.();
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        input.expire();
        resolve();
      }, input.timeoutMs);
    });
    const catalog = configuredNamespaces(input.adapterPath, input.cwd).then(
      (namespaces) => {
        if (timedOut) return;
        for (const selector of selectors) {
          const matches = namespaces.filter(
            ({ proxy, prefixes }) =>
              matchesToolPattern(proxy, selector) ||
              prefixes.some(
                (prefix) => inNamespace(selector, prefix).length > 0,
              ),
          );
          const names = matches.map(({ name }) => name);
          if (
            new Set(matches.map(({ proxy }) => proxy)).size !==
              matches.length ||
            (!hasToolGlob(selector) && names.length > 1)
          ) {
            ambiguous.set(selector, names);
            input.diagnostic(
              `MCP selector ${selector} has ambiguous server matches: ${names.join(', ')}.`,
            );
            continue;
          }
          targets.set(selector, names);
          for (const name of names) pending.add(name);
        }
      },
      () => {
        if (!timedOut)
          input.diagnostic(
            'Could not read configured MCP server names from pi-mcp-adapter.',
          );
      },
    );
    const discover = async () => {
      await Promise.all([catalog, input.start()]);
      if (timedOut) return;
      await Promise.all(
        [...pending].map(async (name) => {
          try {
            await protocol.connect(name);
            // The adapter's status event follows registry synchronization. Wait
            // for it inside the same deadline, never in an input/prompt hook.
            if (!timedOut && snapshots.get(name)?.status !== 'connected') {
              await new Promise<void>((resolve) => waiters.set(name, resolve));
            }
          } catch {
            if (!timedOut) failed.add(name);
          } finally {
            if (!timedOut) pending.delete(name);
          }
        }),
      );
    };
    await Promise.race([deadline, discover()]);
  } finally {
    clearTimeout(timer);
    unsubscribe();
    for (const resolve of waiters.values()) resolve();
  }
  return (selector) => {
    const conflicts = ambiguous.get(selector);
    if (conflicts) return `ambiguous MCP servers: ${conflicts.join(', ')}`;
    const names = targets.get(selector);
    if (!names?.length) return timedOut ? 'MCP discovery timed out' : undefined;
    const outcomes = names.flatMap((name) => {
      const server = snapshots.get(name);
      if (server?.status === 'blocked')
        return [`${name}: ${server.blockedReason ?? 'blocked / not approved'}`];
      if (server?.status === 'failed') return [`${name}: failed`];
      if (server?.status === 'disabled' || server?.status === 'needs-auth')
        return [`${name}: ${server.status}`];
      if (timedOut && pending.has(name)) return [`${name}: timed out`];
      return failed.has(name) ? [`${name}: failed`] : [];
    });
    return outcomes.length > 0 ? outcomes.join('; ') : undefined;
  };
}
