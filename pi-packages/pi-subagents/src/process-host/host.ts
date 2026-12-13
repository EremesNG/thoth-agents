import { spawn } from 'node:child_process';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { subscribeProviderLimits } from '@thoth-agents/pi-core';
import { SubagentStructuredError } from '../error-metadata.js';
import { publishInteractionResponse } from '../interaction-channel.js';
import { getInteractionSessionRegistry } from '../runner/interaction-session-registry.js';
import { loadPiSdkModule } from '../runner/pi-sdk-module.js';
import { runSdkSubagent } from '../runner/sdk-runner.js';
import type {
  LiveSteeringBridge,
  SubagentOrchestratorChannel,
} from '../types.js';
import {
  describeBuildMismatch,
  PARENT_BUILD_ID_ARG,
  PROCESS_HOST_BUILD_ID,
} from './build-identity.js';
import {
  createFrameWriter,
  FrameQueueOverflow,
  readFrames,
  writeFrame,
} from './framing.js';
import {
  type Command,
  type Frame,
  PROCESS_HOST_SCOPE,
  type Ready,
  type Reply,
  type RunInput,
  type RunResult,
} from './protocol.js';
import { createSnapshotEncoder } from './snapshot-wire.js';

Reflect.set(globalThis, PROCESS_HOST_SCOPE, true);

// Reserve stdout for framed messages. SDK/extension logging is diagnostic only.
const stdout = process.stdout;
const transport = {
  write: stdout.write.bind(stdout),
  get writableLength() {
    return stdout.writableLength;
  },
};
stdout.write = process.stderr.write.bind(process.stderr);
const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const cancellation = new AbortController();
const LAUNCH_DEADLINE_RESPONSE_TIMEOUT_MS = 1_000;
let pendingLaunchDeadline:
  | { id: number; finish: (deadlineAt?: number) => void }
  | undefined;
const questions = new Map<number, (text: string, error?: boolean) => void>();
let questionId = 0;
let pendingQuestionCount = 0;
const pendingListeners = new Set<(pending: boolean, count: number) => void>();
let started = false;
let failed = false;
let bridge: LiveSteeringBridge | undefined;
let probeSession: AgentSession | undefined;
const encode = createSnapshotEncoder();
const writer = createFrameWriter(transport, fatal);
stdout.on('error', fatal);

function fatal(error: Error) {
  if (failed) return;
  failed = true;
  writer.close();
  try {
    writeFrame(transport, {
      type: 'fatal',
      error: error.message,
      ...(error instanceof FrameQueueOverflow && {
        metadata: {
          version: 1,
          category: 'unknown',
          code: 'PROCESS_HOST_OUTPUT_QUEUE_LIMIT',
          message: error.message,
          phase: 'runner_session',
          retryable: false,
          partial_result_available: false,
        },
      }),
    } satisfies Frame);
  } catch {
    // If even the fatal frame cannot be written, end the channel rather than
    // let the parent accept a run after silently losing part of its output.
    stdout.destroy(error);
  }
  cancellation.abort(error);
}

function send(frame: Frame) {
  if (failed) return;
  try {
    // Queue deltas, not cumulative object graphs, while the pipe drains.
    writer.send(encode(frame));
  } catch (error) {
    fatal(error instanceof Error ? error : new Error(String(error)));
  }
}

function makeChannel(id: number): SubagentOrchestratorChannel {
  return {
    askQuestion(message, signal) {
      return new Promise((resolve, reject) => {
        const question = ++questionId;
        const finish = (text: string, error?: boolean) => {
          questions.delete(question);
          signal?.removeEventListener('abort', abort);
          if (error) reject(new Error(text));
          else resolve(text);
        };
        const abort = () => {
          send({ type: 'cancel-question', runId: id, questionId: question });
          finish('ask_orchestrator question cancelled.', true);
        };
        if (signal?.aborted)
          return reject(new Error('ask_orchestrator question cancelled.'));
        signal?.addEventListener('abort', abort, { once: true });
        questions.set(question, finish);
        send({ type: 'ask', runId: id, questionId: question, message });
      });
    },
    reportProgress: (message, kind = 'progress') =>
      send({ type: 'notify', runId: id, message, kind }),
    onPendingChange(listener) {
      pendingListeners.add(listener);
      listener(pendingQuestionCount > 0, pendingQuestionCount);
      return () => {
        pendingListeners.delete(listener);
      };
    },
    close(reason) {
      send({ type: 'close-questions', runId: id, reason });
      for (const finish of questions.values()) finish(reason, true);
    },
  };
}

function publishBridge(id: number, requestLaunchDeadline?: true) {
  const details = bridge && {
    supported: bridge.supported,
    detected_pi_version: bridge.detected_pi_version,
  };
  send({ type: 'bridge', runId: id, bridge: details, requestLaunchDeadline });
}

function requestLaunchDeadline(id: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    const signal = cancellation.signal;
    if (signal.aborted) return resolve(undefined);
    const abort = () => finish();
    const finish = (deadlineAt?: number) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      pendingLaunchDeadline = undefined;
      resolve(deadlineAt);
    };
    const timer = setTimeout(finish, LAUNCH_DEADLINE_RESPONSE_TIMEOUT_MS);
    timer.unref();
    signal.addEventListener('abort', abort, { once: true });
    pendingLaunchDeadline = { id, finish };
    publishBridge(id, true);
  });
}

async function run(id: number, input: RunInput): Promise<RunResult> {
  const {
    parentCwd,
    parentProjectTrusted,
    parentGlobalSettings,
    registeredToolNames,
    hasOrchestratorChannel,
    virtualModel,
    interactionResponse,
    ...runnerInput
  } = input;
  const { timeBudget } = runnerInput;
  process.chdir(input.cwd);
  const sdk = await loadPiSdkModule();
  const modelRuntime = await sdk.ModelRuntime.create({
    allowModelNetwork: false,
  });
  const ctx = {
    cwd: parentCwd,
    // Reuse the SDK runner's canonical containment and persisted trust rules.
    // This callback represents the live parent's decision, not the child cwd.
    isProjectTrusted: () => parentProjectTrusted,
    settingsManager: parentGlobalSettings && {
      getGlobalSettings: () => parentGlobalSettings,
    },
    getAllTools: () => registeredToolNames,
    modelRuntime,
  };
  if (interactionResponse) publishInteractionResponse(interactionResponse);
  const unsubscribe = subscribeProviderLimits((entry) => {
    const meta = getInteractionSessionRegistry().get(entry.sessionId);
    if (meta?.origin === 'subagent' && meta.requester?.taskId === input.taskId)
      send({ type: 'provider-limit', runId: id, entry });
  });
  try {
    return await runSdkSubagent(
      {
        ...runnerInput,
        ctx,
        signal: cancellation.signal,
        orchestratorChannel: hasOrchestratorChannel
          ? makeChannel(id)
          : undefined,
        // The same SDK boundaries produce the same snapshots as inline. The
        // wire encoder sends only changed items, followed by their order.
        onActivity: (activity) =>
          send({ type: 'activity', runId: id, activity }),
        registerLiveBridge(value) {
          bridge = value;
          if (!timeBudget) publishBridge(id);
        },
        clearLiveBridge() {
          bridge = undefined;
          publishBridge(id);
        },
        onQueuedMessageStart: () => send({ type: 'queue-consumed', runId: id }),
      },
      {
        virtualModel,
        waitForEventCapacity: writer.waitForCapacity,
        refreshTimeBudget:
          timeBudget &&
          (async () => {
            const deadlineAt = await requestLaunchDeadline(id);
            // An older parent ignores the request flag. Only update this
            // window's deadline, and keep the start snapshot on a bad reply.
            if (
              deadlineAt !== undefined &&
              Number.isSafeInteger(deadlineAt) &&
              deadlineAt >= timeBudget.deadlineAt &&
              deadlineAt <= timeBudget.ceilingAt
            )
              return { ...timeBudget, deadlineAt };
          }),
      },
    );
  } finally {
    unsubscribe();
  }
}

async function handle(command: Command): Promise<void> {
  if (command.op === 'launch-deadline') {
    if (pendingLaunchDeadline && pendingLaunchDeadline.id === command.id)
      pendingLaunchDeadline.finish(command.deadlineAt);
    return;
  }
  if (command.op === 'answer') {
    questions.get(command.questionId)?.(command.text, command.error);
    return;
  }
  if (command.op === 'pending-questions') {
    pendingQuestionCount = command.count;
    for (const listener of pendingListeners)
      listener(command.count > 0, command.count);
    return;
  }
  try {
    let result: Reply | undefined;
    switch (command.op) {
      case 'start':
      case 'probe':
        if (started) throw new Error('Process host accepts only one run');
        started = true;
        cancellation.signal.throwIfAborted();
        if (command.op === 'start')
          result = await run(command.id, command.input);
        else {
          const { runProbe } = await import('./probe.js');
          result = await runProbe(
            command.input,
            makeChannel(command.id),
            cancellation.signal,
            (event) => send({ type: 'event', runId: command.id, event }),
            (session) => {
              probeSession = session;
            },
            writer.waitForCapacity,
          );
        }
        break;
      case 'abort':
        cancellation.abort(new Error('Process host run aborted'));
        await probeSession?.abort();
        break;
      case 'steer':
        if (bridge?.supported) result = await bridge.steer(command.text);
        else if (probeSession?.isStreaming)
          result = await probeSession.steer(command.text);
        else throw new Error('No streaming session to steer');
        break;
      default:
        throw new Error('Unknown process host command');
    }
    send({ type: 'reply', id: command.id, result });
  } catch (error) {
    send({
      type: 'reply',
      id: command.id,
      error: describe(error),
      metadata:
        error instanceof SubagentStructuredError
          ? error.error_metadata
          : undefined,
    });
  }
}

const parentBuild = process.argv
  .find((arg) => arg.startsWith(PARENT_BUILD_ID_ARG))
  ?.slice(PARENT_BUILD_ID_ARG.length);
if (parentBuild !== PROCESS_HOST_BUILD_ID) {
  // A legacy client already treats fatal as a readiness rejection, but can
  // lose an stderr/exit-only diagnostic if stdout closes first.
  writeFrame(transport, {
    type: 'fatal',
    buildMismatch: true,
    error: describeBuildMismatch(parentBuild, PROCESS_HOST_BUILD_ID),
  } satisfies Frame);
  process.exitCode = 1;
} else {
  await serve();
}

async function serve() {
  await loadPiSdkModule();
  // Probe-only stand-in for a bridge subprocess; exits on its own as a fallback.
  const descendant = process.argv.includes('--probe-tree')
    ? spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
        stdio: 'ignore',
        windowsHide: true,
      })
    : undefined;
  descendant?.unref();
  // The first frame deliberately bypasses the version-dependent encoder.
  writeFrame(transport, {
    type: 'ready',
    pid: process.pid,
    buildId: PROCESS_HOST_BUILD_ID,
    descendant: descendant?.pid,
  } satisfies Ready);
  readFrames(
    process.stdin,
    (raw) => {
      const command = raw as Command;
      if (
        !command ||
        typeof command.op !== 'string' ||
        (command.op !== 'launch-deadline' &&
          !Number.isSafeInteger(
            command.op === 'answer'
              ? command.questionId
              : command.op === 'pending-questions'
                ? command.count
                : command.id,
          ))
      )
        throw new Error('Invalid process host command');
      void handle(command).catch(fatal);
    },
    fatal,
  );
  process.stdin.on('end', () => {
    cancellation.abort(new Error('Parent channel closed'));
    void probeSession?.abort().catch(() => {});
  });
}
