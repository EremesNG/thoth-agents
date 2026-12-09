import { describe, expect, test } from 'vitest';
import { classifyRunnerStarvation } from '../../scripts/ci-runner-starvation.mjs';

const starved = {
  name: 'packages-macos',
  status: 'completed',
  conclusion: 'cancelled',
  steps: [],
  runner_name: '',
};
const success = { ...starved, name: 'static', conclusion: 'success' };
const aggregate = {
  ...starved,
  name: 'ci-ok',
  conclusion: 'failure',
  steps: [{ name: 'Require every CI job to succeed' }],
  runner_name: 'GitHub Actions 42',
};

describe('CI runner starvation', () => {
  test.each([
    [
      'runnerless macOS cancellation and derived aggregate failure',
      [success, starved, aggregate],
      true,
    ],
    [
      'macOS matrix job and null runner',
      [
        {
          ...starved,
          name: 'packages-macos (process-host, 22)',
          conclusion: 'failure',
          runner_name: null,
        },
      ],
      true,
    ],
    [
      'a real failure alongside starvation',
      [starved, { ...success, conclusion: 'failure' }, aggregate],
      false,
    ],
    [
      'a macOS failure with steps',
      [
        { ...starved, conclusion: 'failure', steps: [{ name: 'Run tests' }] },
        aggregate,
      ],
      false,
    ],
    [
      'a macOS failure with a runner assigned',
      [{ ...starved, runner_name: 'GitHub Actions 42' }],
      false,
    ],
    [
      'a response with no runner metadata',
      [{ ...starved, runner_name: undefined }],
      false,
    ],
    [
      'a different job sharing the prefix',
      [{ ...starved, name: 'packages-macos-other' }],
      false,
    ],
    [
      'neutral jobs alongside starvation',
      [starved, { ...success, conclusion: 'neutral' }],
      false,
    ],
    ['only the aggregate failed', [success, aggregate], false],
    ['all jobs succeeded', [success], false],
    ['no jobs', [], false],
  ] as const)('%s', (_, jobs, expected) => {
    expect(classifyRunnerStarvation({ jobs })?.starvationOnly).toBe(expected);
  });

  test('rejects an incomplete REST jobs page instead of ignoring unseen failures', () => {
    expect(
      classifyRunnerStarvation({ total_count: 2, jobs: [starved] }),
    ).toBeNull();
  });

  test('ignores unfinished and skipped jobs only while inspecting a pending run', () => {
    const jobs = [
      starved,
      {
        ...success,
        name: 'root-tests (1)',
        status: 'in_progress',
        conclusion: null,
      },
      { ...success, name: 'root-tests (2)', conclusion: 'skipped' },
    ];
    expect(classifyRunnerStarvation({ jobs })).toMatchObject({
      starvationOnly: false,
    });
    expect(classifyRunnerStarvation({ jobs }, { pending: true })).toEqual({
      starvationOnly: true,
      failedJobs: ['packages-macos: cancelled'],
    });
  });
});
