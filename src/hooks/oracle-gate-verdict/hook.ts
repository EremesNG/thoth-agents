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

export function createOracleGateVerdictHook({ directory, storage }: Context) {
  const inFlight = new Map<string, Promise<string | undefined>>();

  async function freezeVerdict(key: string, text: string): Promise<string> {
    const stored = await storage.get(key);
    if (typeof stored === 'string') return stored;
    const summary = {
      ...summarizeGateResult(text, { cwd: directory }),
      agent: 'oracle',
    };
    const verdict = formatGateVerdict(summary);
    await storage.set(key, verdict);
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
        pending = freezeVerdict(key, part.text)
          .catch((error) => {
            // Leave the unchanged report available for explicit validation.
            log('[oracle-gate-verdict] unable to freeze verdict', {
              key,
              error: String(error),
            });
            return undefined;
          })
          .finally(() => inFlight.delete(key));
        inFlight.set(key, pending);
      }
      const verdict = await pending;
      if (verdict === undefined) continue;
      const suffix = `\n\n${verdict}`;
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
