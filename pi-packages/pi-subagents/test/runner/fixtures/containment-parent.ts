import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchProcessHost } from '../../../src/process-host/client.js';
import { processHostPool } from '../../../src/process-host/prewarm.js';

const cwd = process.argv[2];
if (!cwd) throw new Error('Missing containment fixture cwd');
const idleOnly = process.argv[3] === '--idle-only';
if (!idleOnly)
  process.once('message', (message) => {
    if (message === 'exit') process.exit(0);
  });
const env = { ...process.env, PI_CODING_AGENT_DIR: cwd };
const owner = Symbol('session');
const idle = await processHostPool.prepare(owner, cwd, env);
if (!idle) throw new Error('Missing idle host');
writeFileSync(join(cwd, 'idle-host'), String(idle.pid));
if (idleOnly) {
  // No explicit exit or session shutdown: only the idle host remains.
  console.error('Idle parent resources:', process.getActiveResourcesInfo());
} else {
  const host = await launchProcessHost(cwd, { env });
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
    await Promise.all([host.close(), processHostPool.dispose(owner)]);
  }
}
