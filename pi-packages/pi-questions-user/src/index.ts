import type {
  ExtensionAPI,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  publishToolDefinitions,
  type QuestionServiceHandle,
  registerQuestionService,
  type ToolDefinitionHandle,
} from '@thoth-agents/pi-core';
import { buildResult, createState, type QuestionDetails } from './answers.js';
import { getQuestionUIFactory, type QuestionUIHook } from './custom-ui.js';
import { openQuestionDock } from './question-dock.js';
import { createQuestionServiceProvider } from './question-service.js';
import {
  createQuestionRenderBridge,
  createQuestionRenderers,
} from './render.js';
import { runRpcQuestions } from './rpc.js';
import { questionParameters } from './schema.js';
import { validateQuestions } from './validate.js';

export const TOOL_NAME = 'ask_user_question';

export function createQuestionTool(
  uiHook: QuestionUIHook = getQuestionUIFactory,
): ToolDefinition<typeof questionParameters, QuestionDetails> {
  const rendering = createQuestionRenderBridge();
  return {
    name: TOOL_NAME,
    executionMode: 'sequential',
    exposure: 'model-only',
    label: 'Ask User Question',
    description: 'Ask the user one or more questions and read their answers.',
    promptGuidelines: [
      'Use `multiple` for multi-select and `preview` for option details. Custom answers are offered automatically; omit options for free text only.',
    ],
    parameters: questionParameters,
    ...createQuestionRenderers(rendering),
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const validated = validateQuestions(params);
      let state = createState(
        validated.valid ? validated.value : { questions: [] },
      );
      if (!ctx.hasUI)
        return buildResult(state, { cancelled: true, error: 'no_ui' });
      if (!validated.valid)
        return buildResult(state, {
          error: 'invalid_questions',
          issues: validated.issues,
        });
      try {
        signal?.throwIfAborted();
        const customResult = await openQuestionDock(
          ctx,
          toolCallId,
          uiHook,
          {
            state,
            signal,
            onStateChange: (updated) => {
              state = updated;
            },
          },
          () => buildResult(state, { cancelled: true, error: 'aborted' }),
          (collapsed) => rendering.setCollapsed(toolCallId, collapsed),
        );
        // Undefined is UI unavailability (including RPC), not cancellation.
        if (customResult !== undefined) return customResult;
        return await runRpcQuestions(state, ctx.ui, signal);
      } catch (error) {
        if (!signal?.aborted) throw error;
        return buildResult(state, { cancelled: true, error: 'aborted' });
      } finally {
        rendering.finish(toolCallId);
      }
    },
  };
}

export default function registerQuestions(pi: ExtensionAPI): void {
  const tool = createQuestionTool();
  pi.registerTool(tool);
  let publication: ToolDefinitionHandle | undefined;
  let service: QuestionServiceHandle | undefined;
  pi.on('session_start', (_event, ctx) => {
    if (ctx.hasUI) {
      publication ??= publishToolDefinitions([tool]);
      service ??= registerQuestionService(createQuestionServiceProvider());
    }
  });
  pi.on('session_shutdown', () => {
    publication?.withdraw();
    publication = undefined;
    service?.withdraw();
    service = undefined;
  });
  pi.on('before_agent_start', (_event, ctx) => {
    if (!ctx.hasUI)
      pi.setActiveTools(
        pi.getActiveTools().filter((name) => name !== TOOL_NAME),
      );
  });
}
