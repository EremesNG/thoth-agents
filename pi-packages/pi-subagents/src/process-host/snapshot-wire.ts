import type { SubagentThreadItem, SubagentThreadSnapshot } from '../types.js';
import type { Frame, Reply } from './protocol.js';

type SnapshotRef = Omit<SubagentThreadSnapshot, 'items'> & { items: number[] };
type Referenced<T> = T extends { thread_snapshot?: SubagentThreadSnapshot }
  ? Omit<T, 'thread_snapshot'> & { thread_snapshot?: SnapshotRef }
  : T;
type ActivityFrame = Extract<Frame, { type: 'activity' }>;
type ReplyFrame = Extract<Frame, { type: 'reply'; result?: Reply }>;
export type WireFrame =
  | Exclude<Frame, ActivityFrame | ReplyFrame>
  | { type: 'snapshot-item'; item: SubagentThreadItem }
  | (Omit<ActivityFrame, 'activity'> & {
      activity: Referenced<ActivityFrame['activity']>;
    })
  | (Omit<ReplyFrame, 'result'> & { result?: Referenced<Reply> });

/** Refer to previous items by value, including when the history window shifts. */
export function createSnapshotEncoder() {
  let previous = new Map<string, number>();
  let previousLength = 0;
  function* reference(
    snapshot: SubagentThreadSnapshot,
  ): Generator<string, SnapshotRef> {
    const next = new Map<string, number>();
    let length = previousLength;
    const items: number[] = [];
    for (const item of snapshot.items) {
      const json = JSON.stringify(item);
      let index = previous.get(json);
      if (index === undefined) {
        index = length++;
        yield `{"type":"snapshot-item","item":${json}}`;
        // Reuse a newly sent value for identical entries in the same window.
        previous.set(json, index);
      }
      next.set(json, items.length);
      items.push(index);
    }
    previous = next;
    previousLength = items.length;
    return { ...snapshot, items };
  }
  return function* encode(frame: Frame): Generator<string> {
    if (frame.type === 'activity' && frame.activity.thread_snapshot) {
      const { activity } = frame;
      const snapshot = yield* reference(frame.activity.thread_snapshot);
      yield JSON.stringify({
        ...frame,
        activity: { ...activity, thread_snapshot: snapshot },
      } satisfies WireFrame);
    } else if (
      frame.type === 'reply' &&
      'result' in frame &&
      frame.result &&
      typeof frame.result === 'object' &&
      'thread_snapshot' in frame.result &&
      frame.result.thread_snapshot
    ) {
      const snapshot = yield* reference(frame.result.thread_snapshot);
      yield JSON.stringify({
        ...frame,
        result: { ...frame.result, thread_snapshot: snapshot },
      } satisfies WireFrame);
    } else yield JSON.stringify(frame);
  };
}

export function createSnapshotDecoder() {
  let items: SubagentThreadItem[] = [];
  function snapshot(ref: SnapshotRef): SubagentThreadSnapshot {
    items = ref.items.map((index) => {
      const item = items[index];
      if (!Number.isSafeInteger(index) || !item)
        throw new Error('Invalid process host snapshot item reference');
      return item;
    });
    // Later frames may add entries; never append to a delivered snapshot.
    return { ...ref, items: items.slice() };
  }
  return {
    clear() {
      items = [];
    },
    decode(frame: WireFrame): Frame | undefined {
      if (frame.type === 'snapshot-item') {
        items.push(frame.item);
        return;
      }
      if (frame.type === 'activity') {
        const { thread_snapshot, ...activity } = frame.activity;
        return {
          ...frame,
          activity: {
            ...activity,
            ...(thread_snapshot && {
              thread_snapshot: snapshot(thread_snapshot),
            }),
          },
        };
      }
      if (
        frame.type === 'reply' &&
        'result' in frame &&
        frame.result &&
        typeof frame.result === 'object' &&
        'thread_snapshot' in frame.result
      ) {
        const { thread_snapshot, ...result } = frame.result;
        return {
          ...frame,
          result: {
            ...result,
            ...(thread_snapshot && {
              thread_snapshot: snapshot(thread_snapshot),
            }),
          },
        };
      }
      return frame as Frame;
    },
  };
}
