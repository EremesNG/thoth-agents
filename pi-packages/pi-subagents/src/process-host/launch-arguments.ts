import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPackageDir } from '@earendil-works/pi-coding-agent';

export function processHostArguments(
  entry: 'process-host' | 'posix-supervisor',
  ...args: string[]
): string[] {
  const source = new URL(
    entry === 'process-host' ? './host.ts' : './posix-supervisor.ts',
    import.meta.url,
  );
  // Source entrypoints are for workspace development/test only. In both local
  // and installed dist bundles, Pi's jiti keeps import.meta.url at dist/index.ts.
  if (existsSync(source))
    return [
      '--import',
      import.meta.resolve('tsx'),
      fileURLToPath(source),
      ...args,
    ];

  const script = fileURLToPath(new URL(`./${entry}.mjs`, import.meta.url));
  return entry === 'process-host'
    ? [script, getPackageDir(), ...args]
    : [script, ...args];
}
