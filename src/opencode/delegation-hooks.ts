import type { Plugin } from '@opencode/plugin';
import { createDelegateTaskRetryHook } from '../hooks/delegate-task-retry';
import { createJsonErrorRecoveryHook } from '../hooks/json-error-recovery';
import type { OpenCodeDependencies } from './context';

export async function registerDelegationHooks(
  ctx: Plugin.Context,
  _deps: OpenCodeDependencies,
): Promise<void> {
  const retry = createDelegateTaskRetryHook();
  const recover = createJsonErrorRecoveryHook();
  await ctx.tool.hook('execute.after', async (event) => {
    await retry(event);
    await recover(event);
  });
}
