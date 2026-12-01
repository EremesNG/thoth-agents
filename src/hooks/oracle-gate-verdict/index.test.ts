import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import type {
  SessionContext,
  SessionRequestMessage,
} from '@opencode/plugin/promise/session';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as validator from '../../../skills/thoth-sdd/scripts/validate-result.mjs';
import { createOracleGateVerdictHook } from './index';

type Report = Extract<SessionRequestMessage, { role: 'user' }>;

const gate = {
  schemaVersion: 1,
  role: 'oracle',
  status: 'complete',
  conclusion: 'The scoped plan is ready.',
  evidence: [
    {
      id: 'e1',
      kind: 'file',
      locator: 'src/example.ts:1',
      claim: 'The scoped behavior was checked.',
      basis: 'observed',
      uncertainty: 'none',
    },
  ],
  verification: [
    {
      check: 'focused tests',
      method: 'vitest',
      outcome: 'pass',
      evidenceIds: ['e1'],
      reason: 'All focused tests passed.',
    },
  ],
  risks: [],
  openQuestions: [],
  nextAction: null,
  review: { kind: 'plan-review', verdict: 'OKAY' },
};

const fence = (result: unknown) =>
  `\`\`\`thoth-result\n${JSON.stringify(result)}\n\`\`\``;
const wrap = (body: string) =>
  `<subagent sessionID="ses_child" state="completed" description="Review plan">\n${body}\n</subagent>`;
const body = wrap(fence(gate));
const metadata = {
  source: 'subagent',
  childID: 'ses_child',
  agent: 'oracle',
  state: 'completed',
};
const validVerdict =
  'thoth-gate-verdict {"valid":true,"role":"oracle","kind":"plan-review","verdict":"OKAY","mode":"record","record":null,"recordSha256":null,"recordDigest":"none","issues":[],"agent":"oracle"}';
const invalidVerdict =
  'thoth-gate-verdict {"valid":false,"role":null,"kind":null,"verdict":null,"mode":"record","record":null,"recordSha256":null,"recordDigest":"none","issues":[{"code":"ENVELOPE_FORMAT","path":""}],"agent":"oracle"}';
const key = 'gate-verdict/ses_parent/msg_completion';

function report(text = body, overrides: Partial<Report> = {}): Report {
  // OpenCode projects a native synthetic completion as a user-role message.
  return {
    id: 'msg_completion',
    role: 'user',
    metadata,
    content: [{ type: 'text', text }],
    ...overrides,
  };
}

function request(messages: SessionRequestMessage[] = [report()]) {
  return {
    sessionID: 'ses_parent' as SessionContext['sessionID'],
    messages,
  };
}

function storage() {
  const saved = new Map<string, string>();
  return {
    get: vi.fn<Plugin.Context['storage']['get']>(async (key) => saved.get(key)),
    set: vi.fn<Plugin.Context['storage']['set']>(async (key, value) => {
      if (typeof value !== 'string') throw new Error('Expected verdict bytes');
      saved.set(key, value);
    }),
  };
}

function textPart(input: ReturnType<typeof request>) {
  const part = input.messages[0]?.content[0];
  if (part?.type !== 'text') throw new Error('Expected a text part');
  return part.text;
}

afterEach(() => vi.restoreAllMocks());

describe('OpenCode Oracle completion verdicts', () => {
  test.each([
    ['2.3.0', body],
    [
      '2.4.3',
      `<background-result kind="subagent" sessionID="ses_child" state="completed" description="Review plan">\n${fence(gate)}\n</background-result>`,
    ],
  ])('appends the Oracle verdict to the %s projection without changing the transcript', async (_version, text) => {
    const original = Object.freeze(report(text));
    for (const part of original.content) Object.freeze(part);
    Object.freeze(original.content);
    const earlier = report('Ordinary user message', { metadata: undefined });
    const transcript = [original, earlier];
    Object.freeze(transcript);
    const input = request(transcript);
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: storage(),
    });

    await hook(input);

    expect(input.messages).toEqual([
      report(`${text}\n\n${validVerdict}`),
      earlier,
    ]);
    expect(input.messages[1]).toBe(earlier);
    expect(transcript).toEqual([report(text), earlier]);
  });

  test.each([
    [
      'other source',
      report(body, { metadata: { ...metadata, source: 'shell' } }),
    ],
    [
      'non-Oracle agent',
      report(body, { metadata: { ...metadata, agent: 'worker' } }),
    ],
    [
      'error state',
      report(body, { metadata: { ...metadata, state: 'error' } }),
    ],
    [
      'cancelled state',
      report(body, { metadata: { ...metadata, state: 'cancelled' } }),
    ],
    [
      'missing state',
      report(body, { metadata: { source: 'subagent', agent: 'oracle' } }),
    ],
    ['user spoof without metadata', report(body, { metadata: undefined })],
    [
      'part metadata only',
      report(body, {
        metadata: undefined,
        content: [
          { type: 'text', text: body, providerMetadata: { test: metadata } },
        ],
      }),
    ],
    ['missing message id', report(body, { id: undefined })],
    ['non-gate prose', report(wrap('Use the simpler plan.'))],
    ['inline fence mention', report(wrap('Discuss ```thoth-result inline.'))],
  ])('leaves %s unchanged', async (_name, message) => {
    const store = storage();
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const input = request([message]);
    const snapshot = structuredClone(input);

    await hook(input);

    expect(input).toEqual(snapshot);
    expect(input.messages[0]).toBe(message);
    expect(store.get).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
  });

  test('does not duplicate an existing exact adapter tail', async () => {
    const store = storage();
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const input = request();
    await hook(input);
    const delivered = input.messages[0];

    await hook(input);

    expect(input.messages[0]).toBe(delivered);
    expect(textPart(input)).toBe(`${body}\n\n${validVerdict}`);
  });

  test('a child verdict inside the report cannot suppress or replace the adapter verdict', async () => {
    const text = wrap(`${fence(gate)}\n\n${invalidVerdict}`);
    const input = request([report(text)]);
    const store = storage();
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });

    await hook(input);
    await hook(input);

    expect(textPart(input)).toBe(`${text}\n\n${invalidVerdict}`);
    expect(store.set).toHaveBeenCalledExactlyOnceWith(key, invalidVerdict);
  });

  test('persists exact bytes before appending any verdict', async () => {
    const store = storage();
    const started = Promise.withResolvers<void>();
    const committed = Promise.withResolvers<void>();
    store.set.mockImplementationOnce(() => {
      started.resolve();
      return committed.promise;
    });
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const input = request();
    const pending = hook(input);
    try {
      await Promise.race([started.promise, pending]);
      expect(store.set).toHaveBeenCalledExactlyOnceWith(key, validVerdict);
      expect(textPart(input)).toBe(body);
    } finally {
      committed.resolve();
      await pending;
    }
    expect(textPart(input)).toBe(`${body}\n\n${validVerdict}`);
  });

  test('rejects both concurrent first requests and leaves both projections unchanged when their shared write fails', async () => {
    const store = storage();
    const failure = new Error('Storage unavailable');
    store.set.mockRejectedValueOnce(failure);
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const first = request([report(body, { id: 'msg_failed_first' })]);
    const concurrent = structuredClone(first);
    const original = structuredClone(first);
    const results = await Promise.allSettled([hook(first), hook(concurrent)]);

    expect(results).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    expect(first).toEqual(original);
    expect(concurrent).toEqual(original);
    expect(store.set).toHaveBeenCalledOnce();
  });

  test('after a record edit, persists the identical pending bytes before delivery and reuses them after reload', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'thoth-verdict-storage-'));
    try {
      const path = join(directory, 'reviewed.md');
      await writeFile(path, '## Authorization\nAUTHORIZED\n');
      const text = wrap(
        fence({
          ...gate,
          review: {
            kind: 'final-verification',
            verdict: 'PASS',
            reviewedRecord: 'reviewed.md',
            // SHA-256 of the empty prefix before Authorization.
            reviewedRecordSha256:
              'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          },
        }),
      );
      const message = report(text, { id: 'msg_retry_persist' });
      const retryKey = 'gate-verdict/ses_parent/msg_retry_persist';
      const store = storage();
      store.set.mockRejectedValueOnce(new Error('Storage unavailable'));
      const summarize = vi.spyOn(validator, 'summarizeGateResult');
      const options = { directory, storage: store };
      const first = request([message]);
      await expect(createOracleGateVerdictHook(options)(first)).rejects.toThrow(
        'Storage unavailable',
      );
      expect(textPart(first)).toBe(text);
      const frozen = store.set.mock.calls[0]?.[1];
      expect(frozen).toMatch(
        /^thoth-gate-verdict .*"valid":true.*"recordDigest":"match"/,
      );
      expect(await store.get(retryKey)).toBeUndefined();

      await writeFile(path, '# Edited\n## Authorization\nAUTHORIZED\n');
      const second = request([message]);
      await createOracleGateVerdictHook(options)(second);
      expect(await store.get(retryKey)).toBe(frozen);
      expect(textPart(second)).toBe(`${text}\n\n${frozen}`);

      const reloaded = request([message]);
      store.get.mockClear();
      await createOracleGateVerdictHook(options)(reloaded);
      expect(store.get).toHaveBeenCalledExactlyOnceWith(retryKey);
      expect(textPart(reloaded)).toBe(textPart(second));
      expect(summarize).toHaveBeenCalledOnce();
      expect(store.set.mock.calls).toEqual([
        [retryKey, frozen],
        [retryKey, frozen],
      ]);
      expect(await store.get(retryKey)).toBe(frozen);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('does not release an unannotated projection when the verdict lookup fails', async () => {
    const store = storage();
    store.get.mockRejectedValueOnce(new Error('Storage unavailable'));
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const input = request([report(body, { id: 'msg_failed_lookup' })]);
    await expect(hook(input)).rejects.toThrow('Storage unavailable');
    expect(store.set).not.toHaveBeenCalled();
    await hook(input);
    expect(textPart(input)).toBe(`${body}\n\n${validVerdict}`);
  });

  test('reuses stored bytes across requests and reload without calling the validator again', async () => {
    const summarize = vi.spyOn(validator, 'summarizeGateResult');
    const store = storage();
    const options = { directory: process.cwd(), storage: store };
    const hook = createOracleGateVerdictHook(options);
    const first = request();
    await hook(first);
    expect(summarize).toHaveBeenCalledExactlyOnceWith(body, {
      cwd: options.directory,
      openCodeReport: true,
    });

    const second = request();
    const reloaded = request();
    await hook(second);
    await createOracleGateVerdictHook(options)(reloaded);

    expect(textPart(second)).toBe(textPart(first));
    expect(textPart(reloaded)).toBe(textPart(first));
    expect(store.get).toHaveBeenCalledWith(key);
    expect(store.set).toHaveBeenCalledExactlyOnceWith(key, validVerdict);
    expect(summarize).toHaveBeenCalledOnce();
  });

  test('validates and writes only once for concurrent first requests', async () => {
    const summarize = vi.spyOn(validator, 'summarizeGateResult');
    const store = storage();
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const first = request();
    const second = request();

    await Promise.all([hook(first), hook(second)]);

    expect(textPart(first)).toBe(`${body}\n\n${validVerdict}`);
    expect(textPart(second)).toBe(textPart(first));
    expect(summarize).toHaveBeenCalledOnce();
    expect(store.set).toHaveBeenCalledExactlyOnceWith(key, validVerdict);
  });

  test('keeps verdict identities separate across parent sessions and completion ids', async () => {
    const store = storage();
    const hook = createOracleGateVerdictHook({
      directory: process.cwd(),
      storage: store,
    });
    const otherParent = {
      ...request(),
      sessionID: 'ses_other' as SessionContext['sessionID'],
    };
    const otherMessage = request([report(body, { id: 'msg_other' })]);

    await hook(request());
    await hook(otherParent);
    await hook(otherMessage);

    expect(store.set.mock.calls).toEqual([
      [key, validVerdict],
      ['gate-verdict/ses_other/msg_completion', validVerdict],
      ['gate-verdict/ses_parent/msg_other', validVerdict],
    ]);
  });
});
