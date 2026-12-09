import { readFileSync } from 'node:fs';

// Preserve the release gate's existing fail-fast conclusions for unfinished CI.
const failFastConclusions = new Set([
  'failure',
  'cancelled',
  'timed_out',
  'action_required',
  'startup_failure',
  'stale',
]);

function isStarved(job) {
  return (
    /^packages-macos(?: \(.+\))?$/.test(job.name) &&
    (job.conclusion === 'cancelled' || job.conclusion === 'failure') &&
    Array.isArray(job.steps) &&
    job.steps.length === 0 &&
    // gh run view --json jobs omits runner_name; use the REST jobs response.
    (job.runner_name === '' || job.runner_name === null)
  );
}

export function classifyRunnerStarvation(input, { pending = false } = {}) {
  const jobs = input?.jobs;
  if (
    !Array.isArray(jobs) ||
    (input.total_count !== undefined && input.total_count !== jobs.length) ||
    jobs.some(
      (job) =>
        typeof job?.name !== 'string' ||
        (typeof job.conclusion !== 'string' && job.conclusion !== null),
    )
  ) {
    return null;
  }

  const failed = jobs.filter((job) =>
    pending
      ? job.status === 'completed' && failFastConclusions.has(job.conclusion)
      : job.conclusion !== 'success',
  );
  const nonAggregate = failed.filter((job) => job.name !== 'ci-ok');
  return {
    starvationOnly: nonAggregate.length > 0 && nonAggregate.every(isStarved),
    failedJobs: failed.map((job) => `${job.name}: ${job.conclusion}`),
  };
}

if (import.meta.main) {
  const result = classifyRunnerStarvation(JSON.parse(readFileSync(0, 'utf8')), {
    pending: process.argv[2] === '--pending',
  });
  if (!result) {
    console.error('Expected a complete GitHub Actions jobs response on stdin.');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(result));
  }
}
