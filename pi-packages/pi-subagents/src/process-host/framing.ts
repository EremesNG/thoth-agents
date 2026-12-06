import { Buffer } from 'node:buffer';
import type { Readable, Writable } from 'node:stream';

export const FRAME = 'pi-host-v1\t';
const PART = 'pi-host-part-v1\t';
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;
// Keep parsing work per physical frame below the transport's hard limit.
const JSON_BYTES_PER_FRAME = 4 * 1024 * 1024;
const QUEUE_HIGH_WATER_BYTES = JSON_BYTES_PER_FRAME;
const MAX_QUEUE_BYTES = 2 * MAX_FRAME_BYTES;

export class FrameQueueOverflow extends Error {
  constructor() {
    super(
      `Process host output queue exceeded its ${MAX_QUEUE_BYTES}-byte hard limit`,
    );
  }
}

type Output = Pick<Writable, 'write' | 'writableLength'>;

export function writeFrame(stream: Output, frame: unknown): void {
  const line = `${FRAME}${JSON.stringify(frame)}\n`;
  const bytes = Buffer.byteLength(line) - 1;
  if (bytes > MAX_FRAME_BYTES)
    throw new Error('Process host frame exceeds the v1 size limit');
  if (stream.writableLength + bytes > MAX_FRAME_BYTES * 2)
    throw new Error('Process host output queue exceeds the v1 size limit');
  stream.write(line);
}

// Independently parseable JSON subtrees. The large-value path works for a
// single oversized item too, including strings (e.g. as object keys).
function* parts(json: string): Generator<string> {
  if (Buffer.byteLength(json) <= JSON_BYTES_PER_FRAME) {
    yield `${PART}["value",${json}]\n`;
    return;
  }
  const value: unknown = JSON.parse(json);
  if (typeof value === 'string') {
    yield `${PART}["string"]\n`;
    for (let i = 0; i < value.length; i += 65536)
      yield `${PART}["value",${JSON.stringify(value.slice(i, i + 65536))}]\n`;
  } else if (Array.isArray(value)) {
    yield `${PART}["array"]\n`;
    for (const item of value) yield* parts(JSON.stringify(item));
  } else {
    yield `${PART}["object"]\n`;
    for (const [key, item] of Object.entries(value as object)) {
      yield* parts(JSON.stringify(key));
      yield* parts(JSON.stringify(item));
    }
  }
  yield `${PART}["end"]\n`;
}

/** A byte-bounded FIFO. Synchronous event callbacks enqueue; their producer
 * waits at the next awaited event boundary. One physical write is in flight.
 */
export function createFrameWriter(
  stream: Output,
  fail: (error: Error) => void,
) {
  const queue = new Set<{ json: string; bytes: number }>();
  let pendingBytes = 0;
  let capacity: Promise<void> | undefined;
  let resume: (() => void) | undefined;
  let pumping = false;
  let stopped = false;
  function releaseCapacity() {
    resume?.();
    resume = undefined;
    capacity = undefined;
  }
  function close() {
    stopped = true;
    queue.clear();
    pendingBytes = 0;
    releaseCapacity();
  }
  function stop(error: unknown) {
    close();
    fail(error instanceof Error ? error : new Error(String(error)));
  }
  async function flush() {
    pumping = true;
    for (const item of queue) {
      queue.delete(item);
      const { json, bytes } = item;
      const lines =
        bytes - FRAME.length - 1 <= JSON_BYTES_PER_FRAME
          ? [`${FRAME}${json}\n`]
          : parts(json);
      for (const line of lines) {
        if (stopped) return;
        await new Promise<void>((resolve, reject) => {
          stream.write(line, (error) => (error ? reject(error) : resolve()));
        });
      }
      if (stopped) return;
      pendingBytes -= bytes;
      if (pendingBytes < QUEUE_HIGH_WATER_BYTES) releaseCapacity();
    }
    pumping = false;
  }
  return {
    send(batch: Iterable<string>) {
      if (stopped) return;
      for (const json of batch) {
        const bytes = Buffer.byteLength(json) + FRAME.length + 1;
        // Include the active logical record until its last write completes.
        if (pendingBytes + bytes > MAX_QUEUE_BYTES) {
          stop(new FrameQueueOverflow());
          return;
        }
        pendingBytes += bytes;
        queue.add({ json, bytes });
      }
      if (!pumping) void flush().catch(stop);
    },
    waitForCapacity() {
      if (pendingBytes < QUEUE_HIGH_WATER_BYTES) return;
      capacity ??= new Promise<void>((resolve) => {
        resume = resolve;
      });
      return capacity;
    },
    close,
  };
}

type Container =
  | { kind: 'array'; value: unknown[] }
  | { kind: 'object'; value: Record<string, unknown>; key?: string }
  | { kind: 'string'; value: string[] };

function collectParts(receive: (frame: unknown) => void) {
  const stack: Container[] = [];
  function push(value: unknown) {
    const current = stack.at(-1);
    if (!current) receive(value);
    else if (current.kind === 'array') current.value.push(value);
    else if (current.kind === 'string' && typeof value === 'string')
      current.value.push(value);
    else if (current.kind === 'object') {
      if (current.key !== undefined) {
        // Match JSON.parse, including for an own property named __proto__.
        Object.defineProperty(current.value, current.key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        current.key = undefined;
      } else if (typeof value === 'string') current.key = value;
      else throw new Error('Invalid process host object key');
    } else throw new Error('Invalid process host string fragment');
  }
  return {
    get pending() {
      return stack.length !== 0;
    },
    clear() {
      stack.length = 0;
    },
    read([op, value]: [string, unknown?]) {
      switch (op) {
        case 'array':
          stack.push({ kind: op, value: [] });
          break;
        case 'object':
          stack.push({ kind: op, value: {} });
          break;
        case 'string':
          stack.push({ kind: op, value: [] });
          break;
        case 'value':
          push(value);
          break;
        case 'end': {
          const current = stack.pop();
          if (
            !current ||
            (current.kind === 'object' && current.key !== undefined)
          )
            throw new Error('Invalid process host fragment terminator');
          push(
            current.kind === 'string' ? current.value.join('') : current.value,
          );
          break;
        }
        default:
          throw new Error('Unknown process host fragment');
      }
    },
  };
}

/** Bound bytes before decoding or parsing, including unterminated lines. */
export function readFrames(
  stream: Readable,
  receive: (frame: unknown) => void,
  fail: (error: Error) => void,
): () => void {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const fragments = collectParts(receive);
  let bytes = 0;
  let chunks: Buffer[] = [];
  const close = () => {
    stream.off('data', onData);
    stream.off('end', onEnd);
    chunks = [];
    bytes = 0;
    fragments.clear();
  };
  const onEnd = () => {
    if (bytes || fragments.pending)
      fail(new Error('Truncated process host frame'));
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
        chunks.push(part);
        if (end === -1) break;
        const line = decoder.decode(
          chunks.length === 1 ? part : Buffer.concat(chunks, bytes),
        );
        chunks = [];
        bytes = 0;
        if (line.startsWith(PART))
          fragments.read(JSON.parse(line.slice(PART.length)));
        else if (line.startsWith(FRAME)) {
          const frame = JSON.parse(line.slice(FRAME.length));
          if (fragments.pending) {
            // A terminal writer failure can interrupt an oversized logical
            // record after some parts have already been written to the pipe.
            if (frame?.type !== 'fatal')
              throw new Error('Unsupported or interleaved process host frame');
            fragments.clear();
          }
          receive(frame);
        } else throw new Error('Unsupported or interleaved process host frame');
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
