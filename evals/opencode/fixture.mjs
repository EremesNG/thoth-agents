import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';

const pathKeys = [
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'TEMP',
  'TMP',
  'TMPDIR',
  'OPENCODE_TEST_HOME',
  'OPENCODE_CONFIG_DIR',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'THOTH_AGENTS_LOG_FILE',
  'THOTH_E2E_SCRIPT',
  'THOTH_E2E_REQUESTS',
  'THOTH_E2E_READY',
];

function sse(turn, delta, reason) {
  const chunk = (delta, finish_reason) => ({
    id: `chatcmpl-fixture-${turn}`,
    object: 'chat.completion.chunk',
    created: 1,
    model: 'scripted',
    choices: [{ index: 0, delta, finish_reason }],
  });
  const data = [
    chunk({ role: 'assistant', ...delta }, null),
    chunk({}, reason),
  ];
  return new Response(
    `${data.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')}data: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

async function holdReply() {
  const child = spawn(
    process.env.THOTH_E2E_NODE,
    ['-e', "process.stdout.write('ready\\n'); setInterval(() => {}, 1000);"],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
  );
  await once(child.stdout, 'data');
  const ready = process.env.THOTH_E2E_READY;
  writeFileSync(
    `${ready}.tmp`,
    JSON.stringify({ cli: process.pid, descendant: child.pid }),
  );
  renameSync(`${ready}.tmp`, ready);
  // Keep the request held even when Linux terminates and reaps the child first.
  await new Promise(() => {});
}

export default {
  id: 'thoth-test.scripted-model',
  async setup(ctx) {
    const script = JSON.parse(
      readFileSync(process.env.THOTH_E2E_SCRIPT, 'utf8'),
    );
    const turns = new Map();
    await ctx.session.hook(
      'http.request',
      async (event) => {
        const body = await event.request.clone().json();
        const parentID = event.request.headers.get(
          'x-opencode-parent-session-id',
        );
        const key = `${event.sessionID}/${event.kind}`;
        const turn = (turns.get(key) ?? 0) + 1;
        turns.set(key, turn);
        appendFileSync(
          process.env.THOTH_E2E_REQUESTS,
          `${JSON.stringify({
            sessionID: event.sessionID,
            parentID,
            agent: event.agent,
            kind: event.kind,
            turn,
            authenticated:
              event.request.headers.get('authorization') ===
              'Bearer fixture-only-dummy',
            body,
            cwd: process.cwd(),
            paths: Object.fromEntries(
              pathKeys.map((key) => [key, process.env[key] ?? null]),
            ),
          })}\n`,
        );

        if (event.kind === 'title') {
          event.response = sse(
            turn,
            { content: 'Fixture verdict path' },
            'stop',
          );
          return;
        }
        if (script.hold) await holdReply();

        if (script.oracle && event.kind === 'primary') {
          if (event.agent === 'oracle') {
            event.response = sse(
              turn,
              { content: script.oracle.reply },
              'stop',
            );
            return;
          }
          if (event.agent === 'orchestrator' && turn === 1) {
            event.response = sse(
              turn,
              {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_fixture_oracle',
                    type: 'function',
                    function: {
                      name: 'subagent',
                      arguments: JSON.stringify({
                        agent: 'oracle',
                        description: 'Verify isolated fixture',
                        prompt: script.oracle.prompt,
                        background: true,
                      }),
                    },
                  },
                ],
              },
              'tool_calls',
            );
            return;
          }
        }
        const hasReport = body.messages.some(
          (message) =>
            message.role === 'user' &&
            JSON.stringify(message.content).includes('<background-result '),
        );
        const content =
          script.oracle && !hasReport
            ? 'Fixture parent yielded while Oracle runs.'
            : (script.reply ?? 'Fixture model replied.');
        event.response = sse(turn, { content }, 'stop');
      },
      { providerID: 'mock' },
    );
  },
};
