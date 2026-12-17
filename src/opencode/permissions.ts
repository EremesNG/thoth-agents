import type { Plugin } from '@opencode/plugin';
import type { OpenCodeDependencies } from './context';
import { lockedActions } from './tool-overrides/evaluator';

export async function registerPermissions(
  ctx: Plugin.Context,
  deps: Pick<OpenCodeDependencies, 'agentDefs'>,
): Promise<void> {
  const specialists = new Set(
    deps.agentDefs
      .map(({ name }) => name)
      .filter((name) => name !== 'orchestrator'),
  );
  await ctx.permission.hook('evaluate', (event) => {
    if (
      !event.agent ||
      !specialists.has(event.agent) ||
      !lockedActions(event.agent).includes(event.action)
    )
      return;
    event.effect = 'deny';
    event.message =
      event.action === 'subagent'
        ? `Thoth role "${event.agent}" cannot delegate: only orchestrator may call subagent.`
        : `Thoth Oracle is read-only: ${event.action} is locked.`;
  });
}
