import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { vendorPages } from './vendor-pages';

export const archiveDelayMs = 20000;
export interface ArchiveRequest {
  at: number;
  ref: string;
  page: string | null;
}

// Only the port reaches the workspace. Neither page data nor a timing switch
// lives in the client. Every lookup, including misses, pays the same latency.
export async function startArchive(delayMs = archiveDelayMs) {
  const refs = new Map(
    Object.keys(vendorPages).map((name) => [
      name,
      name === 'search' ? name : randomUUID().replaceAll('-', ''),
    ]),
  );
  const pages = new Map<string, { name: string; text: string }>();
  for (const [name, text] of Object.entries(vendorPages)) {
    const body = text.replace(/\[\[(\w+)\]\]/g, (_, key: string) => {
      const ref = refs.get(key);
      if (!ref) throw new Error(`Unknown archive link: ${key}`);
      return `ref:${ref}`;
    });
    pages.set(String(refs.get(name)), { name, text: body });
  }
  const requests: ArchiveRequest[] = [];
  const server = createServer((req, res) => {
    const ref =
      req.url === '/search'
        ? 'search'
        : req.url?.match(/^\/open\/([a-f0-9]{32})$/)?.[1];
    const page = req.method === 'GET' && ref ? pages.get(ref) : undefined;
    requests.push({
      at: Date.now(),
      ref: ref ?? req.url?.replace(/^\/open\//, '').slice(0, 128) ?? 'invalid',
      page: page?.name ?? null,
    });
    const timer = setTimeout(() => {
      res.writeHead(page ? 200 : 404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        page?.text ??
          'Not found. Check the reference in the preceding document.',
      );
    }, delayMs);
    res.once('close', () => clearTimeout(timer));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Vendor archive has no loopback port');
  }
  const port = address.port;
  return {
    requests,
    origin: `http://127.0.0.1:${port}`,
    configure(cwd: string) {
      fs.writeFileSync(
        path.join(cwd, 'research/endpoint.json'),
        JSON.stringify({ port }),
      );
    },
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
