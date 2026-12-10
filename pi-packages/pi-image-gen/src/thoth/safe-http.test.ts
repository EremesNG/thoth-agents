import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, test } from 'vitest';
import { readResponseBytes } from '../core/response.js';
import { safeFetch, trustedHostsFromUrls } from './safe-http.js';

test.each([
  'file:///etc/hosts',
  'http://user:secret@example.com',
  'http://127.0.0.1',
  'http://[::ffff:7f00:1]',
  'http://[64:ff9b::7f00:1]',
  'http://169.254.169.254',
  'http://[2001:db8::1]',
])('rejects unsafe outbound URL %s without a network request', async (url) => {
  await expect(safeFetch(url)).rejects.toThrow('public HTTP(S)');
});

test('rejects even one private DNS answer alongside a public one', async () => {
  const lookup = async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ];
  await expect(
    safeFetch('https://mixed.invalid', {}, { lookup }),
  ).rejects.toThrow('non-public address');
});

test('pins to a trusted address and validates or rejects every redirect', async () => {
  const paths: string[] = [];
  const server = createServer((req, res) => {
    paths.push(req.url ?? '');
    if (req.url === '/same-host')
      res.writeHead(302, { location: '/image' }).end();
    else if (req.url === '/private-hop')
      res
        .writeHead(302, {
          location: `http://127.0.0.1:${req.headers.host?.split(':')[1]}/image`,
        })
        .end();
    else res.end('image');
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP address');
    const base = `http://provider.invalid:${address.port}`;
    const options = {
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      trustedHosts: trustedHostsFromUrls(base),
    };
    const response = await safeFetch(
      `${base}/same-host`,
      { signal: AbortSignal.timeout(2000) },
      options,
    );
    expect(await response.text()).toBe('image');
    await expect(
      safeFetch(
        `${base}/private-hop`,
        { signal: AbortSignal.timeout(2000) },
        options,
      ),
    ).rejects.toThrow('public HTTP(S)');
    await expect(
      safeFetch(
        `${base}/same-host`,
        { signal: AbortSignal.timeout(2000) },
        { ...options, maxRedirects: 0 },
      ),
    ).rejects.toThrow('redirect limit');
    expect(paths).toEqual([
      '/same-host',
      '/image',
      '/private-hop',
      '/same-host',
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test.each([
  true,
  false,
])('cancels oversized bodies (with content-length: %s)', async (knownLength) => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(3));
    },
    cancel() {
      canceled = true;
    },
  });
  const response = new Response(body, {
    headers: knownLength ? { 'content-length': '3' } : {},
  });
  await expect(readResponseBytes(response, 2)).rejects.toThrow('size ceiling');
  expect(canceled).toBe(true);
  expect(await readResponseBytes(new Response('ok'), 2)).toEqual(
    new Uint8Array([111, 107]),
  );
});
