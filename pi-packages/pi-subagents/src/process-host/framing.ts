import { Buffer } from 'node:buffer';
import type { Readable, Writable } from 'node:stream';

export const FRAME = 'pi-host-v1\t';
const PART = 'pi-host-part-v1\t';
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;
// Keep parsing work per physical frame below the transport's hard limit.
const JSON_BYTES_PER_FRAME = 4 * 1024 * 1024;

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

/** A FIFO for synchronous producers. At most one large physical write is in flight. */
export function createFrameWriter(
  stream: Output,
  fail: (error: Error) => void,
) {
  const queue: string[][] = [];
  let pumping = false;
  let stopped = false;
  function close() {
    stopped = true;
    queue.length = 0;
  }
  async function flush() {
    pumping = true;
    while (!stopped) {
      const batch = queue.shift();
      if (!batch) break;
      for (const json of batch) {
        if (stopped) return;
        const lines =
          Buffer.byteLength(json) <= JSON_BYTES_PER_FRAME
            ? [`${FRAME}${json}\n`]
            : parts(json);
        for (const line of lines) {
          if (stopped) return;
          await new Promise<void>((resolve, reject) => {
            stream.write(line, (error) => (error ? reject(error) : resolve()));
          });
        }
      }
    }
    pumping = false;
  }
  return {
    send(batch: string[]) {
      if (stopped) return;
      queue.push(batch);
      if (!pumping)
        void flush().catch((error) => {
          close();
          fail(error instanceof Error ? error : new Error(String(error)));
        });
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
        else if (line.startsWith(FRAME) && !fragments.pending)
          receive(JSON.parse(line.slice(FRAME.length)));
        else throw new Error('Unsupported or interleaved process host frame');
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
