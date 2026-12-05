import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { ProviderLimitEntry } from '@thoth-agents/pi-core';
import { launchInJob } from '@thoth-agents/pi-core/windows-job';
import { SubagentStructuredError } from '../error-metadata.js';
import type { LiveSteeringBridge, SubagentActivity } from '../types.js';
import { readFrames, writeFrame } from './framing.js';
import type {
  Command,
  Frame,
  HostEvent,
  HostResult,
  Ready,
  Reply,
  Request,
  RunInput,
  RunResult,
  StartInput,
} from './protocol.js';

interface Options {
  env?: NodeJS.ProcessEnv;
  ask?: (message: string) => string | Promise<string>;
  probeTree?: boolean;
}
type HostEvents = {
  event: [HostEvent];
  activity: [SubagentActivity];
  'provider-limit': [ProviderLimitEntry];
  bridge: [Omit<LiveSteeringBridge, 'steer'> | undefined];
  'queue-consumed': [];
  notify: [string];
  ask: [string];
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

export async function launchProcessHost(cwd: string, options: Options = {}) {
  const entry = fileURLToPath(new URL('./host.ts', import.meta.url));
  const args = [
    '--import',
    import.meta.resolve('tsx'),
    entry,
    ...(process.platform === 'win32' && options.probeTree
      ? ['--probe-tree']
      : []),
  ];
  const env = options.env ?? process.env;
  const transport =
    process.platform === 'win32'
      ? await launchInJob({ file: process.execPath, args, cwd, env })
      : spawn(process.execPath, args, { cwd, env, windowsHide: true });
  const { stdin, stdout, stderr } = transport;
  const events = new EventEmitter<HostEvents>();
  const pending = new Map<
    number,
    ReturnType<typeof deferred<Reply | undefined>>
  >();
  const ready = deferred<Ready>();
  void ready.promise.catch(() => {});
  let sequence = 0;
  let activeRun: number | undefined;
  let failure: Error | undefined;
  let diagnostics = '';
  const log = (value: unknown) => {
    diagnostics = (diagnostics + String(value)).slice(-4096);
  };
  const fail = (error: Error) => {
    failure ??= error;
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const exited =
    'exited' in transport
      ? transport.exited
      : new Promise<{ code: number | null }>((resolve, reject) => {
          transport.once('error', reject);
          transport.once('exit', (code) => resolve({ code }));
        });
  void exited.then(
    ({ code }) =>
      fail(
        new Error(
          `Process host exited (${code})${diagnostics ? `: ${diagnostics.trim()}` : ''}`,
        ),
      ),
    fail,
  );
  stderr.on('data', log);
  for (const stream of [stdin, stdout, stderr]) stream.on('error', fail);
  const write = (command: Command) => writeFrame(stdin, command);
  stdout.on('end', () => fail(new Error('Process host output closed')));
  const stopReading = readFrames(
    stdout,
    (raw) => {
      const frame = raw as Frame;
      switch (frame.type) {
        case 'ready':
          ready.resolve(frame);
          break;
        case 'event':
          if (frame.runId === activeRun) events.emit('event', frame.event);
          break;
        case 'activity':
          if (frame.runId === activeRun)
            events.emit('activity', frame.activity);
          break;
        case 'provider-limit':
          if (frame.runId === activeRun)
            events.emit('provider-limit', frame.entry);
          break;
        case 'bridge':
          if (frame.runId === activeRun) events.emit('bridge', frame.bridge);
          break;
        case 'queue-consumed':
          if (frame.runId === activeRun) events.emit('queue-consumed');
          break;
        case 'notify':
          if (frame.runId === activeRun) events.emit('notify', frame.message);
          break;
        case 'fatal':
          fail(new Error(frame.error));
          break;
        case 'reply': {
          const request = pending.get(frame.id);
          pending.delete(frame.id);
          if (frame.id === activeRun) activeRun = undefined;
          if ('error' in frame)
            request?.reject(
              frame.metadata
                ? new SubagentStructuredError(frame.metadata)
                : new Error(frame.error),
            );
          else request?.resolve(frame.result);
          break;
        }
        case 'ask': {
          if (frame.runId !== activeRun) break;
          const answer = (text: string, error?: boolean) => {
            if (!failure && activeRun === frame.runId)
              write({
                op: 'answer',
                questionId: frame.questionId,
                text,
                error,
              });
          };
          void Promise.resolve()
            .then(() => {
              events.emit('ask', frame.message);
              if (!options.ask)
                throw new Error('No parent orchestrator handler');
              return options.ask(frame.message);
            })
            .then(
              (text) => answer(text),
              (error) => answer(String(error), true),
            )
            .catch(fail);
          break;
        }
        default:
          throw new Error('Unknown process host frame');
      }
    },
    fail,
  );
  async function request(command: Request) {
    if (failure) throw failure;
    const id = ++sequence;
    if (
      (command.op === 'start' || command.op === 'probe') &&
      activeRun === undefined
    )
      activeRun = id;
    const result = deferred<Reply | undefined>();
    pending.set(id, result);
    try {
      write({ ...command, id });
    } catch (error) {
      pending.delete(id);
      if (activeRun === id) activeRun = undefined;
      throw error;
    }
    return result.promise;
  }
  let closing: Promise<void> | undefined;
  async function close() {
    try {
      if ('terminate' in transport) {
        await transport.terminate(5000);
        // Job accounting can reach zero before the target releases its cwd.
        // Keep the loop alive for the helper's separate, native exit signal.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            exited,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () =>
                  reject(
                    new Error('Process host exit acknowledgement timed out'),
                  ),
                5000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timer);
          await transport.release();
        }
      } else {
        transport.kill('SIGKILL');
        await exited;
      }
    } finally {
      fail(new Error('Process host closed'));
      stopReading();
      for (const stream of [stdin, stdout, stderr]) stream.destroy();
    }
  }
  return {
    ready: ready.promise,
    events,
    async start(input: StartInput): Promise<HostResult> {
      const result = await request({ op: 'probe', input });
      if (!result || typeof result !== 'object' || !('text' in result))
        throw new Error('Process host returned no probe result');
      return result;
    },
    async run(input: RunInput): Promise<RunResult> {
      const result = await request({ op: 'start', input });
      if (
        !result ||
        typeof result !== 'object' ||
        !('result' in result) ||
        typeof result.result !== 'string'
      )
        throw new Error('Process host returned no runner result');
      return result;
    },
    async steer(text: string) {
      const result = await request({ op: 'steer', text });
      if (result !== 'queued' && result !== 'handled')
        throw new Error('Process host returned no steering disposition');
      return result;
    },
    async abort() {
      await request({ op: 'abort' });
    },
    close: () => (closing ??= close()),
  };
}
