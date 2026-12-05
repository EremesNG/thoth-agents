import { Buffer } from 'node:buffer';
import type { Readable, Writable } from 'node:stream';

export const FRAME = 'pi-host-v1\t';
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export function writeFrame(
  stream: Pick<Writable, 'write' | 'writableLength'>,
  frame: unknown,
): void {
  const line = `${FRAME}${JSON.stringify(frame)}\n`;
  const bytes = Buffer.byteLength(line) - 1;
  if (bytes > MAX_FRAME_BYTES)
    throw new Error('Process host frame exceeds the v1 size limit');
  // Activity callbacks are synchronous. Fail visibly instead of buffering an
  // unbounded queue if the other process stops reading.
  if (stream.writableLength + bytes > MAX_FRAME_BYTES * 2)
    throw new Error('Process host output queue exceeds the v1 size limit');
  stream.write(line);
}

/** Bound bytes before decoding or parsing, including unterminated lines. */
export function readFrames(
  stream: Readable,
  receive: (frame: unknown) => void,
  fail: (error: Error) => void,
): () => void {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let bytes = 0;
  let parts: Buffer[] = [];
  const close = () => {
    stream.off('data', onData);
    stream.off('end', onEnd);
    parts = [];
    bytes = 0;
  };
  const onEnd = () => {
    if (bytes) fail(new Error('Truncated process host frame'));
    close();
  };
  function onData(chunk: Buffer) {
    let start = 0;
    try {
      while (start < chunk.length) {
        const end = chunk.indexOf(10, start);
        const part = chunk.subarray(start, end === -1 ? undefined : end);
        bytes += part.length;
        if (bytes > MAX_FRAME_BYTES)
          throw new Error('Process host frame exceeds the v1 size limit');
        parts.push(part);
        if (end === -1) break;
        const line = decoder.decode(
          parts.length === 1 ? part : Buffer.concat(parts, bytes),
        );
        parts = [];
        bytes = 0;
        if (!line.startsWith(FRAME))
          throw new Error('Unsupported process host protocol frame');
        receive(JSON.parse(line.slice(FRAME.length)));
        start = end + 1;
      }
    } catch (error) {
      close();
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  }
  stream.on('data', onData);
  stream.on('end', onEnd);
  return close;
}
