export function classifyRunnerStarvation(
  input: unknown,
  options?: { pending?: boolean },
): { starvationOnly: boolean; failedJobs: string[] } | null;
