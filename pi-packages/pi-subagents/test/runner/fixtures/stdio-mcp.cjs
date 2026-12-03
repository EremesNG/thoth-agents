const fs = require('node:fs');
const readline = require('node:readline');
const [marker, mode] = process.argv.slice(2);
fs.writeFileSync(marker, String(process.pid));
if (mode === 'fail') process.exit(1);

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (mode === 'hang' || id === undefined) return;
  const result =
    method === 'initialize'
      ? {
          protocolVersion: params.protocolVersion,
          serverInfo: { name: 'fixture', version: '1' },
          capabilities: { tools: {} },
        }
      : method === 'tools/list'
        ? {
            tools: [
              {
                name: 'lookup',
                description: 'Fixture lookup',
                inputSchema: { type: 'object' },
              },
            ],
          }
        : {};
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
});
