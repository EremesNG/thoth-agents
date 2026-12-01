import type { Plugin } from '@opencode/plugin';
import type { SessionContext } from '@opencode/plugin/promise/session';
import {
  formatGateVerdict,
  summarizeGateResult,
} from '../../../skills/thoth-sdd/scripts/validate-result.mjs';
import { log } from '../../utils/logger';

type Context = {
  directory: string;
  storage: Pick<Plugin.Context['storage'], 'get' | 'set'>;
};

const PROCESS_VERDICTS = Symbol.for('thoth-agents.opencode-gate-verdict.v1');
const shared = globalThis as typeof globalThis & {
  [PROCESS_VERDICTS]?: {
    inFlight: Map<string, Promise<string>>;
    unpersisted: Map<string, string>;
  };
};

export function createOracleGateVerdictHook({ directory, storage }: Context) {
  // Survive plugin reloads in this process. A process restart cannot recover
  // verdict bytes whose persistence never succeeded.
  shared[PROCESS_VERDICTS] ??= { inFlight: new Map(), unpersisted: new Map() };
  const { inFlight, unpersisted } = shared[PROCESS_VERDICTS];

  async function freezeVerdict(key: string, text: string): Promise<string> {
    let verdict = unpersisted.get(key);
    if (verdict === undefined) {
      // A failed lookup cannot distinguish a missing verdict from frozen bytes.
      // Do not release a request with an unannotated or recalculated prefix.
      const stored = await storage.get(key);
      if (typeof stored === 'string') return stored;
      const summary = {
        ...summarizeGateResult(text, { cwd: directory, openCodeReport: true }),
        agent: 'oracle',
      };
      verdict = formatGateVerdict(summary);
      unpersisted.set(key, verdict);
    }
    try {
      await storage.set(key, verdict);
      unpersisted.delete(key);
    } catch (error) {
      // Deliver the frozen bytes now; replay will retry persisting these bytes.
      log('[oracle-gate-verdict] unable to persist verdict', {
        key,
        error: String(error),
      });
    }
    return verdict;
  }

  return async (
    request: Pick<SessionContext, 'sessionID' | 'messages'>,
  ): Promise<void> => {
    const { sessionID, messages } = request;
    let projection: SessionContext['messages'] | undefined;
    for (const [index, message] of messages.entries()) {
      const { metadata, id } = message;
      // The host projects synthetic completion reports as user messages.
      if (
        message.role !== 'user' ||
        !id ||
        metadata?.source !== 'subagent' ||
        metadata.agent !== 'oracle' ||
        metadata.state !== 'completed'
      )
        continue;

      const partIndex = message.content.findIndex(
        (part) =>
          part.type === 'text' &&
          part.text.split(/\r\n?|\n/).includes('```thoth-result'),
      );
      const part = message.content[partIndex];
      if (part?.type !== 'text') continue;

      const key = `gate-verdict/${sessionID}/${id}`;
      let pending = inFlight.get(key);
      if (!pending) {
        pending = freezeVerdict(key, part.text).finally(() =>
          inFlight.delete(key),
        );
        inFlight.set(key, pending);
      }
      const suffix = `\n\n${await pending}`;
      // Compare only the exact frozen line at the tail, not child text inside the report.
      if (part.text.endsWith(suffix)) continue;
      // Replace only the projection; the transcript array and parts are untouched.
      projection ??= [...messages];
      const content = [...message.content];
      content[partIndex] = { ...part, text: part.text + suffix };
      projection[index] = { ...message, content };
    }
    if (projection) request.messages = projection;
  };
}
