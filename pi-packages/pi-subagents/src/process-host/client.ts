import { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import type { ProviderLimitEntry } from '@thoth-agents/pi-core';
import { launchInJob } from '@thoth-agents/pi-core/windows-job';
import { SubagentStructuredError } from '../error-metadata.js';
import type {
  LiveSteeringBridge,
  SubagentActivity,
  SubagentNotifyKind,
  SubagentOrchestratorChannel,
} from '../types.js';
import {
  describeBuildMismatch,
  PARENT_BUILD_ID_ARG,
  PROCESS_HOST_BUILD_ID,
  ProcessHostBuildMismatch,
} from './build-identity.js';
import { readFrames, writeFrame } from './framing.js';
import { processHostArguments } from './launch-arguments.js';
import {
  type HostCleanupReport,
  launchPosixProcessHost,
} from './posix-transport.js';
import type {
  Command,
  HostEvent,
  HostResult,
  Ready,
  Reply,
  Request,
  RunInput,
  RunResult,
  StartInput,
} from './protocol.js';
import { createSnapshotDecoder, type WireFrame } from './snapshot-wire.js';

interface RunHandlers {
  getLaunchDeadline?: () => number | undefined;
  ask?: (message: string, signal: AbortSignal) => string | Promise<string>;
  onPendingChange?: SubagentOrchestratorChannel['onPendingChange'];
  closeQuestions?: SubagentOrchestratorChannel['close'];
}
interface Options extends RunHandlers {
  env?: NodeJS.ProcessEnv;
  probeTree?: boolean;
}
export type ProcessHost = Awaited<ReturnType<typeof launchProcessHost>>;
type HostEvents = {
  event: [HostEvent];
  activity: [SubagentActivity];
  'provider-limit': [ProviderLimitEntry];
  bridge: [Omit<LiveSteeringBridge, 'steer'> | undefined];
  'queue-consumed': [];
  notify: [string, SubagentNotifyKind];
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

function unknownFrame(kind: unknown): SubagentStructuredError {
  const frameKind =
    typeof kind === 'string' && kind ? kind.slice(0, 80) : '(missing type)';
  return new SubagentStructuredError({
    version: 1,
    category: 'unknown',
    message: `Unknown process host frame: ${frameKind}`,
    code: 'PROCESS_HOST_UNKNOWN_FRAME',
    phase: 'runner_session',
    retryable: false,
    partial_result_available: false,
    details: { frame_kind: frameKind },
  });
}

function fatalError(frame: Extract<WireFrame, { type: 'fatal' }>): Error {
  if (frame.buildMismatch) return new ProcessHostBuildMismatch(frame.error);
  return frame.metadata
    ? new SubagentStructuredError(frame.metadata)
    : new Error(frame.error);
}

export async function launchProcessHost(cwd: string, options: Options = {}) {
  const args = processHostArguments(
    'process-host',
    `${PARENT_BUILD_ID_ARG}${PROCESS_HOST_BUILD_ID}`,
    ...(process.platform === 'win32' && options.probeTree
      ? ['--probe-tree']
      : []),
  );
  const env = options.env ?? process.env;
  const transport =
    process.platform === 'win32'
      ? await launchInJob({ file: process.execPath, args, cwd, env })
      : launchPosixProcessHost(args, cwd, env);
  const { stdin, stdout, stderr } = transport;
  const events = new EventEmitter<HostEvents>();
  const pending = new Map<
    number,
    ReturnType<typeof deferred<Reply | undefined>>
  >();
  const ready = deferred<Ready>();
  void ready.promise.catch(() => {});
  let receivedReady = false;
  let sequence = 0;
  let activeRun: number | undefined;
  let activeHandlers: RunHandlers | undefined;
  let unsubscribePending: (() => void) | undefined;
  const questions = new Map<number, AbortController>();
  const snapshots = createSnapshotDecoder();
  const endRun = () => {
    snapshots.clear();
    activeRun = undefined;
    activeHandlers = undefined;
    unsubscribePending?.();
    unsubscribePending = undefined;
    for (const question of questions.values()) question.abort();
    questions.clear();
  };
  let failure: Error | undefined;
  const unavailable = deferred<void>();
  let diagnostics = '';
  const log = (value: unknown) => {
    diagnostics = (diagnostics + String(value)).slice(-4096);
  };
  const fail = (error: Error) => {
    failure ??= error;
    unavailable.resolve(undefined);
    endRun();
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const { exited } = transport;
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
      const wire = raw as WireFrame;
      if (!receivedReady) {
        // Do not dispatch version-dependent frames until the build agrees.
        if (wire?.type === 'fatal') throw fatalError(wire);
        if (wire?.type !== 'ready')
          throw new Error('Expected the process host ready handshake first');
        if (wire.buildId !== PROCESS_HOST_BUILD_ID)
          throw new ProcessHostBuildMismatch(
            describeBuildMismatch(PROCESS_HOST_BUILD_ID, wire.buildId),
          );
        receivedReady = true;
        ready.resolve(wire);
        return;
      }
      const kind = (raw as { type?: unknown } | null)?.type;
      if (typeof kind !== 'string') throw unknownFrame(kind);
      if (kind === 'snapshot-item' && activeRun === undefined) return;
      const frame = snapshots.decode(wire);
      if (!frame) return;
      switch (frame.type) {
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
          if (frame.runId !== activeRun) break;
          // Sample and publish the live bridge in the same parent turn. Any
          // later extension takes the normal live steering path.
          if (frame.requestLaunchDeadline === true) {
            const deadlineAt = activeHandlers?.getLaunchDeadline?.();
            if (deadlineAt !== undefined)
              write({ op: 'launch-deadline', id: frame.runId, deadlineAt });
          }
          events.emit('bridge', frame.bridge);
          break;
        case 'queue-consumed':
          if (frame.runId === activeRun) events.emit('queue-consumed');
          break;
        case 'notify':
          if (frame.runId === activeRun)
            events.emit(
              'notify',
              frame.message,
              frame.kind === 'problem' ? 'problem' : 'progress',
            );
          break;
        case 'fatal':
          fail(fatalError(frame));
          break;
        case 'reply': {
          const request = pending.get(frame.id);
          pending.delete(frame.id);
          if (frame.id === activeRun) endRun();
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
          const { questionId, message } = frame;
          const controller = new AbortController();
          questions.set(questionId, controller);
          const answer = (text: string, error?: boolean) => {
            if (questions.get(questionId) !== controller) return;
            questions.delete(questionId);
            write({ op: 'answer', questionId, text, error });
          };
          // Register with the parent before processing a later cancel or
          // close frame, even when the frames arrive in one stream chunk.
          const ask = async () => {
            events.emit('ask', message);
            if (!activeHandlers?.ask)
              throw new Error('No parent orchestrator handler');
            return activeHandlers.ask(message, controller.signal);
          };
          void ask()
            .then(
              (text) => answer(text),
              (error) =>
                answer(
                  error instanceof Error ? error.message : String(error),
                  true,
                ),
            )
            .catch(fail);
          break;
        }
        case 'cancel-question': {
          if (frame.runId !== activeRun) break;
          const question = questions.get(frame.questionId);
          questions.delete(frame.questionId);
          question?.abort();
          break;
        }
        case 'close-questions':
          if (frame.runId === activeRun)
            activeHandlers?.closeQuestions?.(frame.reason);
          break;
        default:
          throw unknownFrame(kind);
      }
    },
    fail,
  );
  async function request(command: Request, handlers = options) {
    if (!receivedReady) await ready.promise;
    if (failure) throw failure;
    const id = ++sequence;
    const startsRun =
      (command.op === 'start' || command.op === 'probe') &&
      activeRun === undefined;
    if (startsRun) {
      activeRun = id;
      activeHandlers = handlers;
    }
    const result = deferred<Reply | undefined>();
    pending.set(id, result);
    try {
      write({ ...command, id });
    } catch (error) {
      pending.delete(id);
      if (startsRun) endRun();
      throw error;
    }
    if (startsRun) {
      try {
        unsubscribePending = handlers.onPendingChange?.((isPending, count) => {
          try {
            write({
              op: 'pending-questions',
              count: count ?? Number(isPending),
            });
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)));
          }
        });
        if (failure) endRun();
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }
    return result.promise;
  }
  // Windows uses named-pipe sockets; POSIX uses sockets for its stdio pipes
  // plus a separate supervisor process/IPC channel. None should hold Pi open
  // while the host is idle: the job or supervisor still watches parent death.
  function setKeepAlive(keepAlive: boolean) {
    const method = keepAlive ? 'ref' : 'unref';
    for (const stream of [stdin, stdout, stderr]) (stream as Socket)[method]();
    if ('setKeepAlive' in transport) transport.setKeepAlive(keepAlive);
  }
  let closing: Promise<HostCleanupReport | undefined> | undefined;
  async function close() {
    // Explicit session shutdown waits for containment, even with no other work.
    setKeepAlive(true);
    try {
      if ('terminate' in transport) {
        // Job accounting can reach zero before the target releases its cwd.
        // Keep the loop alive for the helper's separate, native exit signal.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await transport.terminate(5000);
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
      } else return await transport.close();
    } finally {
      fail(new Error('Process host closed'));
      stopReading();
      for (const stream of [stdin, stdout, stderr]) stream.destroy();
    }
  }
  return {
    ready: ready.promise,
    get available() {
      return !failure && !closing;
    },
    unavailable: unavailable.promise,
    setKeepAlive,
    events,
    async start(input: StartInput): Promise<HostResult> {
      const result = await request({ op: 'probe', input });
      if (!result || typeof result !== 'object' || !('text' in result))
        throw new Error('Process host returned no probe result');
      return result;
    },
    async run(input: RunInput, handlers?: RunHandlers): Promise<RunResult> {
      const result = await request({ op: 'start', input }, handlers);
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
