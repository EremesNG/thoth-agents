import { expect, it, vi } from 'vitest';
import {
  createAskOrchestratorTool,
  createNotifyOrchestratorTool,
} from '../../src/runner/orchestrator-tool.js';

it('asks only questions with a message-only model-only schema', async () => {
  const askQuestion = vi.fn(async () => 'approved');
  const reportProgress = vi.fn();
  const tool = createAskOrchestratorTool({
    askQuestion,
    reportProgress,
    onPendingChange: () => () => {},
    close: () => {},
  });
  expect(Object.keys(tool.parameters.properties)).toEqual(['message']);
  expect(tool.parameters).toMatchObject({ additionalProperties: false });
  expect(tool.exposure).toBe('model-only');
  const result = await tool.execute(
    'id',
    { message: 'scope?' },
    undefined,
    undefined,
    {} as any,
  );
  expect(result.content).toEqual([{ type: 'text', text: 'approved' }]);
  expect(askQuestion).toHaveBeenCalledWith('scope?', undefined);
  expect(reportProgress).not.toHaveBeenCalled();
});

it('notifies immediately without asking a question and is model-only', async () => {
  const reportProgress = vi.fn();
  const askQuestion = vi.fn(() => new Promise<string>(() => {}));
  const tool = createNotifyOrchestratorTool({
    askQuestion,
    reportProgress,
    onPendingChange: () => () => {},
    close: () => {},
  });
  expect(tool.parameters).toMatchObject({
    required: ['message'],
    additionalProperties: false,
    properties: { kind: { enum: ['progress', 'problem'] } },
  });
  expect(tool.exposure).toBe('model-only');
  expect(
    (
      await tool.execute(
        'id',
        { message: 'checkpoint' },
        undefined,
        undefined,
        {} as any,
      )
    ).content,
  ).toEqual([{ type: 'text', text: 'Progress recorded.' }]);
  expect(reportProgress).toHaveBeenCalledWith('checkpoint');
  expect(askQuestion).not.toHaveBeenCalled();
});

it('submits a task problem without waiting for a reply or delivery', async () => {
  const reportProgress = vi.fn(() => new Promise<void>(() => {}));
  const askQuestion = vi.fn(() => new Promise<string>(() => {}));
  const tool = createNotifyOrchestratorTool({
    askQuestion,
    reportProgress,
    onPendingChange: () => () => {},
    close: () => {},
  });
  const result = await tool.execute(
    'id',
    { message: 'Missing credentials', kind: 'problem' },
    undefined,
    undefined,
    {} as any,
  );
  expect(reportProgress).toHaveBeenCalledExactlyOnceWith(
    'Missing credentials',
    'problem',
  );
  expect(askQuestion).not.toHaveBeenCalled();
  expect(result).toEqual({
    content: [{ type: 'text', text: 'Problem report submitted.' }],
    details: {},
  });
});
