import { fileURLToPath } from 'node:url';
import { launchProcessHost } from '../../../src/process-host/client.js';

const cwd = process.argv[2];
if (!cwd) throw new Error('Missing containment fixture cwd');
process.once('message', (message) => {
  if (message === 'exit') process.exit(0);
});
const host = await launchProcessHost(cwd, {
  env: { ...process.env, PI_CODING_AGENT_DIR: cwd },
});
try {
  await host.ready;
  await host.start({
    cwd,
    agent: { name: 'worker', instructions: 'Run the test tool' },
    model: { provider: 'containment-fixture', id: 'fixture' },
    tools: ['spike_busy'],
    extensions: [
      fileURLToPath(new URL('./containment-tool.ts', import.meta.url)),
    ],
    prompt: 'Run the test tool',
  });
} finally {
  await host.close();
}
