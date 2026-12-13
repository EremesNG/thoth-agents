import { resolveIcon } from '@thoth-agents/pi-core';
import {
  agentIcon,
  themeDim,
  themeError,
  themeFg,
  themeTitle,
} from '../completion-message.js';
import { iconAwareRenderer } from '../icon-aware-component.js';
import {
  boxedComponent,
  emptyComponent,
  toolRenderState,
} from './components.js';
import { resolveExpandHint } from './expansion-hint.js';

export function renderSubagentExtendCall(_args?: any, _theme?: any) {
  return emptyComponent();
}

export const renderSubagentExtendResult = iconAwareRenderer(
  function renderSubagentExtendResult(
    result: any,
    options: any,
    theme: any,
    context?: any,
  ) {
    const renderState = toolRenderState(result, options, context);
    const failed = Boolean(renderState.context.isError);
    const { expanded } = options ?? {};
    const details = result?.details ?? {};
    const archPrefix = themeFg(theme, 'accent', agentIcon());
    const title = `${archPrefix} ${themeTitle(theme, failed ? `subagent extend ${resolveIcon('separator', '·')} failed` : 'subagent extend')}`;

    if (failed || !details.task_id) {
      const text = result?.content?.[0]?.text ?? details.error ?? '';
      return boxedComponent(
        [failed ? themeError(theme, text) : themeDim(theme, text)],
        {
          title,
          label: 'subagent extend',
          error: text,
          theme,
          ...renderState,
          wrapped: true,
        },
      );
    }

    const lines = [
      `task_id: ${details.task_id}`,
      `added: ${details.added_ms}ms ${resolveIcon('separator', '·')} extensions remaining: ${details.extensions_remaining}`,
    ];
    const childNotice = details.child_notice
      ? `child_notice: ${details.child_notice}`
      : undefined;
    if (childNotice) lines.push(themeDim(theme, childNotice));
    if (expanded) {
      lines.push(
        themeDim(theme, `extensions used: ${details.extensions_used}`),
        themeDim(theme, `deadline_at: ${details.deadline_at}`),
      );
    } else {
      lines.push(themeDim(theme, resolveExpandHint('to expand', context)));
    }
    return boxedComponent(lines, {
      title,
      label: 'subagent extend',
      compact: {
        summary: [details.task_id],
        tail: [
          `+${details.added_ms}ms`,
          `${details.extensions_remaining} left`,
        ],
        body: childNotice ? [childNotice] : [],
      },
      theme,
      ...renderState,
      wrapped: true,
    });
  },
);
