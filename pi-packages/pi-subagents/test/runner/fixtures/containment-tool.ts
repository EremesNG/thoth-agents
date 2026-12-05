import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { fixtureProvider } from '../../../src/process-host/fixture.js';

export default function containmentTool(pi: ExtensionAPI) {
  pi.registerProvider('containment-fixture', fixtureProvider(['spike_busy']));
  pi.registerTool({
    name: 'spike_busy',
    label: 'Containment fixture',
    description: 'Start a process tree and block synchronously.',
    parameters: Type.Object({}),
    async execute(_id, _params, _signal, _update, ctx) {
      const hold = (role: string) => `
        process.on('SIGTERM', () => {});
        require('node:fs').writeFileSync(${JSON.stringify(join(ctx.cwd, role))}, String(process.pid));
        setTimeout(() => {}, 30000);
      `;
      const options = { stdio: 'ignore', windowsHide: true } as const;
      const group = spawn(
        process.execPath,
        ['-e', hold('group-member')],
        options,
      );
      group.unref();
      const detached = spawn(
        process.execPath,
        [
          '-e',
          `
        const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(hold('setsid-grandchild'))}], { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        ${hold('detached-child')}
      `,
        ],
        {
          ...options,
          detached: true,
          env: { ...process.env, TEST_DETACHED: '1' },
        },
      );
      detached.unref();
      writeFileSync(join(ctx.cwd, 'blocked-host'), String(process.pid));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20_000);
      return {
        content: [{ type: 'text', text: 'Fixture finished' }],
        details: {},
      };
    },
  });
}
