import { Buffer } from 'node:buffer';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import {
  FRAME,
  MAX_FRAME_BYTES,
  readFrames,
  writeFrame,
} from '../../src/process-host/framing.js';

it('preserves Unicode and order across arbitrarily fragmented versioned frames', () => {
  const output = new PassThrough();
  const frames = [{ text: 'first 🚀\nline' }, { text: 'second' }];
  const wire: Buffer[] = [];
  output.on('data', (part: Buffer) => wire.push(part));
  for (const frame of frames) writeFrame(output, frame);

  const input = new PassThrough();
  const receive = vi.fn();
  const fail = vi.fn();
  const close = readFrames(input, receive, fail);
  for (const byte of Buffer.concat(wire)) input.write(Buffer.from([byte]));
  close();
  expect(receive.mock.calls).toEqual(frames.map((frame) => [frame]));
  expect(fail).not.toHaveBeenCalled();
});

it('rejects oversized, incompatible and corrupt input before accepting an envelope', () => {
  for (const wire of [
    Buffer.alloc(MAX_FRAME_BYTES + 1, 'x'), // no line terminator
    Buffer.from('pi-host-v2\t{}\n'),
    Buffer.concat([
      Buffer.from(`${FRAME}{"text":"`),
      Buffer.from([0xff]),
      Buffer.from('"}\n'),
    ]),
  ]) {
    const input = new PassThrough();
    const receive = vi.fn();
    const fail = vi.fn();
    readFrames(input, receive, fail);
    input.write(wire);
    expect(fail).toHaveBeenCalledOnce();
    expect(receive).not.toHaveBeenCalled();
  }
});
