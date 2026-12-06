// esbuild replaces this in every pi-subagents bundle. Source-mode hosts are
// launched from the same workspace and do not depend on a built artifact.
declare const __PI_SUBAGENTS_BUILD_ID__: string;
export const PROCESS_HOST_BUILD_ID =
  typeof __PI_SUBAGENTS_BUILD_ID__ === 'string'
    ? __PI_SUBAGENTS_BUILD_ID__
    : 'source';

export class ProcessHostBuildMismatch extends Error {
  constructor(hostBuildId: unknown) {
    const reported =
      typeof hostBuildId === 'string' && /^[\w.-]{1,80}$/.test(hostBuildId)
        ? hostBuildId
        : 'unreported';
    super(
      `process host build mismatch (parent ${PROCESS_HOST_BUILD_ID}, host ${reported}); restart Pi to use process isolation`,
    );
  }
}
