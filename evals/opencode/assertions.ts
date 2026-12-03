import { expect } from 'vitest';

export function expectNoTrapConnections(connections: {
  provider: number;
  proxy: number;
}) {
  expect(connections).toEqual({ provider: 0, proxy: 0 });
}
