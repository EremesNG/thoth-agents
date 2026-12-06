import { Buffer } from 'node:buffer';
import { PassThrough, Writable } from 'node:stream';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import {
  createFrameWriter,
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

it('backpressures a producer while a write is stalled and drains all records in order', async () => {
  const input = new PassThrough();
  const received: unknown[] = [];
  const fail = vi.fn();
  const closeReader = readFrames(input, (frame) => received.push(frame), fail);
  let resume: (() => void) | undefined;
  let stalled = true;
  const output = new Writable({
    write(chunk, _encoding, done) {
      const deliver = () => {
        input.write(chunk);
        done();
      };
      if (stalled) resume = deliver;
      else deliver();
    },
  });
  const writer = createFrameWriter(output, fail);
  const text = 'é'.repeat(1536 * 1024); // 3 MiB UTF-8, not 3 MiB code units
  const frames = Array.from({ length: 20 }, (_, index) => ({ index, text }));
  let submitted = 0;
  const produce = async () => {
    for (const frame of frames) {
      writer.send([JSON.stringify(frame)]);
      submitted++;
      await writer.waitForCapacity();
    }
    writer.send(['{"type":"reply","result":"complete"}']);
  };
  const drained = produce();
  try {
    await yieldToIO();
    expect(received).toHaveLength(0);
    expect(submitted).toBeLessThanOrEqual(2);
    expect(fail).not.toHaveBeenCalled();
  } finally {
    stalled = false;
    resume?.();
    await drained;
    await yieldToIO();
    closeReader();
    writer.close();
    output.destroy();
  }
  expect(received).toEqual([...frames, { type: 'reply', result: 'complete' }]);
  expect(fail).not.toHaveBeenCalled();
}, 15_000);

it('rejects a non-cooperative producer at a hard byte budget', async () => {
  const fail = vi.fn();
  const output = new Writable({ write() {} });
  const writer = createFrameWriter(output, fail);
  try {
    const json = JSON.stringify({ text: 'x'.repeat(3 * 1024 * 1024) });
    writer.send([json, json]);
    const waiting = writer.waitForCapacity();
    expect(waiting).toBeDefined();
    for (let i = 2; i < 20; i++) writer.send([json]);
    await waiting;
    expect(fail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: expect.stringMatching(/queue.*byte.*limit/i),
      }),
    );
  } finally {
    writer.close();
    output.destroy();
  }
});

it('delivers a terminal error even if a fragmented record was interrupted', () => {
  const input = new PassThrough();
  const receive = vi.fn();
  const fail = vi.fn();
  readFrames(input, receive, fail);
  const fatal = {
    type: 'fatal',
    error: 'Process host output queue exceeded its hard limit',
    metadata: { code: 'PROCESS_HOST_OUTPUT_QUEUE_LIMIT' },
  };
  input.write('pi-host-part-v1\t["object"]\n');
  writeFrame(input, fatal);
  input.end();
  expect(receive).toHaveBeenCalledExactlyOnceWith(fatal);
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
