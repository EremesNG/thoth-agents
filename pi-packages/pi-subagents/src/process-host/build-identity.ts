// esbuild replaces this in every pi-subagents bundle. Source-mode hosts are
// launched from the same workspace and do not depend on a built artifact.
declare const __PI_SUBAGENTS_BUILD_ID__: string;
export const PROCESS_HOST_BUILD_ID =
  typeof __PI_SUBAGENTS_BUILD_ID__ === 'string'
    ? __PI_SUBAGENTS_BUILD_ID__
    : 'source';

export const PARENT_BUILD_ID_ARG = '--parent-build-id=';

export function describeBuildMismatch(parent: unknown, host: unknown): string {
  const reported = (id: unknown) =>
    typeof id === 'string' && /^[\w.-]{1,80}$/.test(id) ? id : 'unreported';
  return `process host build mismatch (parent ${reported(parent)}, host ${reported(host)}); restart Pi to use process isolation`;
}

export class ProcessHostBuildMismatch extends Error {}
