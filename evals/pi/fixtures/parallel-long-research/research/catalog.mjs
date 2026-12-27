import { readFileSync } from 'node:fs';

const [action, reference, extra] = process.argv.slice(2);
const ref = reference?.replace(/^ref:/, '');
let route;
if (action === 'search' && !reference) route = 'search';
else if (action === 'open' && ref && !extra)
  route = `open/${encodeURIComponent(ref)}`;
else {
  console.error('Usage: node research/catalog.mjs search | open <reference>');
  process.exit(2);
}

const { port } = JSON.parse(
  readFileSync(new URL('./endpoint.json', import.meta.url), 'utf8'),
);
const response = await fetch(`http://127.0.0.1:${port}/${route}`, {
  signal: AbortSignal.timeout(50000),
});
console.log(await response.text());
