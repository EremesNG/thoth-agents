import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The parent gets this directory from the SDK that Pi's extension loader
// aliases to. A Pi-installed extension need not share node_modules with Pi.
const piPackageDir = process.argv[2];
if (!piPackageDir)
  throw new Error('Process host requires the Pi SDK directory');
const piManifest = pathToFileURL(join(piPackageDir, 'package.json')).href;
const dist = new URL('./', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(dist) &&
      (specifier.startsWith('@earendil-works/') || specifier === 'typebox')
    ) {
      return nextResolve(specifier, { ...context, parentURL: piManifest });
    }
    return nextResolve(specifier, context);
  },
});

// esbuild keeps this import in a separate native ESM chunk so that its static
// SDK imports resolve only after the hook is installed.
await import('./host.js');
