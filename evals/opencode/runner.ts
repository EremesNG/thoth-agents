import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveCli, runCli, verifyCli } from './cli.js';
import { buildIsolatedEnv } from './environment.js';

const repo = resolve(import.meta.dirname, '../..');
const model = 'mock/scripted';

type FixtureScript = {
  oracle?: { prompt: string; reply: string };
  worker?: { prompt: string; reply: string };
  reply?: string;
  hold?: true;
};

type ModelMessage = {
  role: string;
  content?: string | { text?: string }[];
};

type RequestRow = {
  sessionID: string;
  parentID: string | null;
  kind: string;
  agent: string;
  turn: number;
  authenticated: boolean;
  body: { messages: ModelMessage[] };
  cwd: string;
  paths: Record<string, string | null>;
};

type RunResult = Awaited<ReturnType<typeof runCli>> & {
  requests: RequestRow[];
  requestsJsonl: string;
  trapConnections: { provider: number; proxy: number };
  root: string;
};

type Scenario = {
  /** Omit to disable interception (the provider trap must see the attempt). */
  script?: FixtureScript;
  prompt?: string;
  parentEnv?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  onStart?: (paths: { root: string; readinessFile: string }) => void;
  inspect?: (run: RunResult) => void | Promise<void>;
};

function json(file: string, value: unknown) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function startTrap(serveError: boolean) {
  let connections = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    connections++;
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    if (!serveError) {
      socket.destroy();
      return;
    }
    socket.once('data', () =>
      socket.end(
        'HTTP/1.1 400 Bad Request\r\nContent-Length: 19\r\nConnection: close\r\n\r\nProvider trap hit!\n',
      ),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected a TCP trap address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      server.close();
      await once(server, 'close');
    },
    get connections() {
      return connections;
    },
  };
}

function writeConfig(
  root: string,
  cwd: string,
  providerURL: string,
  script?: FixtureScript,
) {
  const plugins = [pathToFileURL(repo).href];
  if (script) {
    const fixture = join(root, 'fixture-package');
    mkdirSync(fixture);
    json(join(fixture, 'package.json'), {
      name: 'thoth-e2e-fixture',
      type: 'module',
      exports: './fixture.mjs',
    });
    copyFileSync(
      join(import.meta.dirname, 'fixture.mjs'),
      join(fixture, 'fixture.mjs'),
    );
    plugins.push(pathToFileURL(fixture).href);
  }
  json(join(cwd, 'opencode.json'), {
    plugins,
    model,
    enabled_providers: ['mock'],
    snapshots: false,
    providers: {
      mock: {
        name: 'Fixture',
        package: '@ai-sdk/openai-compatible',
        settings: {
          apiKey: 'fixture-only-dummy',
          baseURL: `${providerURL}/v1`,
        },
        models: {
          scripted: {
            name: 'Scripted',
            capabilities: { tools: true },
            limit: { context: 32768, output: 4096 },
          },
        },
      },
    },
  });
  json(join(cwd, 'thoth-agents.json'), {
    agents: { orchestrator: { model }, oracle: { model }, worker: { model } },
    disabled_mcps: ['exa', 'context7', 'grep_app'],
    fallback: { enabled: false },
  });
  writeFileSync(join(cwd, 'fixture.txt'), 'Isolated fixture.\n');
}

export async function runOpenCode(scenario: Scenario): Promise<RunResult> {
  const parent = scenario.parentEnv ?? process.env;
  const bin = resolveCli(parent);
  const root = mkdtempSync(join(tmpdir(), 'thoth-opencode-e2e-'));
  let provider: Awaited<ReturnType<typeof startTrap>> | undefined;
  let proxy: Awaited<ReturnType<typeof startTrap>> | undefined;
  try {
    const { cwd, env: isolated } = buildIsolatedEnv(root, parent);
    provider = await startTrap(true);
    proxy = await startTrap(false);
    const paths = {
      THOTH_E2E_SCRIPT: join(root, 'script.json'),
      THOTH_E2E_REQUESTS: join(root, 'requests.jsonl'),
      THOTH_E2E_READY: join(root, 'readiness.json'),
    };
    const env = {
      ...isolated,
      ...paths,
      HTTP_PROXY: proxy.url,
      HTTPS_PROXY: proxy.url,
      ALL_PROXY: proxy.url,
      NO_PROXY: 'localhost,127.0.0.1',
      THOTH_E2E_NODE: process.execPath,
    };
    await verifyCli(bin, { cwd, env });
    if (!existsSync(join(repo, 'dist/index.js')))
      throw new Error(
        'OpenCode E2E requires the built plugin: run pnpm run build first.',
      );
    if (scenario.script) json(paths.THOTH_E2E_SCRIPT, scenario.script);
    writeConfig(root, cwd, provider.url, scenario.script);
    scenario.onStart?.({ root, readinessFile: paths.THOTH_E2E_READY });
    const result = await runCli(
      bin,
      [
        'run',
        '--standalone',
        '--format',
        'json',
        '--agent',
        'orchestrator',
        '--model',
        model,
        '--title',
        'Mock delegation E2E',
        '--print-logs',
        scenario.prompt ?? 'Delegate to Oracle and verify receipt.',
      ],
      { cwd, env },
      scenario.timeoutMs ?? 35_000,
    );
    const requestsJsonl = existsSync(paths.THOTH_E2E_REQUESTS)
      ? readFileSync(paths.THOTH_E2E_REQUESTS, 'utf8')
      : '';
    const run = {
      ...result,
      root,
      requestsJsonl,
      requests: requestsJsonl
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RequestRow),
      trapConnections: {
        provider: provider.connections,
        proxy: proxy.connections,
      },
    };
    await scenario.inspect?.(run);
    return run;
  } finally {
    try {
      await Promise.all([provider?.close(), proxy?.close()]);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

function messageText(message: ModelMessage) {
  return typeof message.content === 'string'
    ? message.content
    : (message.content ?? []).map((part) => part.text ?? '').join('\n');
}

export function firstOracleReport(rows: RequestRow[]) {
  return firstChildReport(rows, 'oracle');
}

export function firstChildReport(
  rows: RequestRow[],
  role: 'oracle' | 'worker',
) {
  const child = rows.find(
    (row) => row.agent === role && row.kind === 'primary' && row.parentID,
  );
  if (!child)
    throw new Error(`Fixture did not receive a ${role} child request`);
  for (const row of rows) {
    if (
      row.agent !== 'orchestrator' ||
      row.sessionID !== child.parentID ||
      row.parentID !== null ||
      row.kind !== 'primary'
    )
      continue;
    const reports = row.body.messages.filter(
      (message) =>
        message.role === 'user' &&
        messageText(message).startsWith('<background-result '),
    );
    if (!reports.length) continue;
    if (reports.length !== 1)
      throw new Error(`Expected one background report; got ${reports.length}`);
    const text = messageText(reports[0]);
    if (!text.includes(`sessionID="${child.sessionID}" state="completed"`))
      throw new Error(
        `First completion report did not identify the ${role} child`,
      );
    const prefix = 'thoth-gate-verdict ';
    const verdictLines = (message: ModelMessage) =>
      messageText(message)
        .split(/\r?\n/)
        .filter((line) => line.startsWith(prefix));
    if (
      row.body.messages.some(
        (message) => message !== reports[0] && verdictLines(message).length,
      )
    )
      throw new Error('Found a gate verdict outside the child report');
    return {
      text,
      verdicts: verdictLines(reports[0]).map(
        (line) => JSON.parse(line.slice(prefix.length)) as unknown,
      ),
    };
  }
  throw new Error('No parent request carried a background completion report');
}
