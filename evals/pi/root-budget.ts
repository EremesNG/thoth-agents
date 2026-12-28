import type { AssistantMessage, ModelCost } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';

type Receipt = Pick<AssistantMessage, 'stopReason'> & {
  usage: Pick<
    AssistantMessage['usage'],
    'input' | 'cacheRead' | 'cacheWrite'
  > & {
    cost: { total: number };
  };
};
interface Prefix {
  header: string;
  messages: string[];
  tokens: number;
}

// Only the cache breakpoint moves when the client appends a turn. Compare
// complete messages (not substrings), including all tool inputs and signatures.
function messageKey(message: { role: string; content: unknown }) {
  const content =
    typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : message.content;
  if (!Array.isArray(content)) throw new Error('unknown message content');
  return JSON.stringify({
    ...message,
    content: content.map(({ cache_control: _, ...block }) => block),
  });
}
// Anthropic downsizes images; its documented maximum is 4,784 tokens each.
const IMAGE_TOKENS = 5000;
/** One token per UTF-8 byte, except encoded images, which have a known cap. */
function tokenBound(value: unknown) {
  let images = 0;
  const text = JSON.stringify(value, (_key, entry) => {
    if (entry?.type !== 'image') return entry;
    images++;
    return { ...entry, source: undefined };
  });
  return Buffer.byteLength(text) + images * IMAGE_TOKENS;
}
function inputBound(body: string, previous?: Prefix) {
  const { messages, ...header } = JSON.parse(body, (key, value) => {
    if (
      (key === 'type' &&
        ['document', 'audio', 'video', 'container_upload'].includes(value)) ||
      (value?.type === 'image' &&
        (value.source?.type !== 'base64' ||
          typeof value.source.data !== 'string')) ||
      (key === 'cache_control' && value?.ttl === '1h')
    )
      throw new Error('unsupported media or long cache write');
    return value;
  });
  if (!Array.isArray(messages) || header.thread || header.container)
    throw new Error('unknown request context');
  const prefix: Prefix = {
    header: JSON.stringify(header),
    messages: messages.map(messageKey),
    tokens: 0,
  };
  const matches =
    previous &&
    previous.header === prefix.header &&
    previous.messages.every((value, index) => value === prefix.messages[index]);
  // Not the SDK's chars/4 estimate. Leave extra room for provider framing and
  // tool formatting on every request.
  const tokens =
    2048 +
    (matches
      ? previous.tokens + tokenBound(messages.slice(previous.messages.length))
      : tokenBound({ ...header, messages }));
  return { prefix, tokens };
}

/** One account per live root. A failed/unknown attempt keeps its entire hold. */
export class RootBudget {
  private reported = 0;
  private reserved = 0;
  private previous?: Prefix;
  private stopped = false;
  private readonly inputPrice: number;
  private readonly outputPrice: number;
  constructor(
    private readonly model: { id: string; cost: ModelCost },
    private readonly limit: number,
    private readonly breach: (reason: string) => void,
    private readonly transport = globalThis.fetch,
    private readonly maxTokens = 12000,
  ) {
    const rates = [model.cost, ...(model.cost.tiers ?? [])];
    this.inputPrice = Math.max(
      ...rates.flatMap((rate) => [rate.input, rate.cacheRead, rate.cacheWrite]),
    );
    this.outputPrice = Math.max(...rates.map((rate) => rate.output));
    if (
      ![this.inputPrice, this.outputPrice, limit, maxTokens].every(
        (n) => Number.isFinite(n) && n > 0,
      )
    )
      throw new Error('Root requires known pricing and a positive budget');
  }
  private stop(reason: string): never {
    if (!this.stopped) this.breach(reason);
    this.stopped = true;
    throw new Error(reason);
  }
  request() {
    // A stream can perform several sends (including retries). Only the last
    // successful send can be reconciled with this stream's final receipt.
    let pending: { amount: number; prefix: Prefix } | undefined;
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (this.stopped) throw new Error('Root budget closed');
      let body: string;
      try {
        if (
          typeof init?.body !== 'string' ||
          init.method !== 'POST' ||
          new URL(String(url)).pathname !== '/v1/messages'
        )
          throw new Error('unsupported transport');
        const payload = JSON.parse(init.body);
        if (
          payload.model !== this.model.id ||
          !Number.isSafeInteger(payload.max_tokens) ||
          payload.max_tokens <= 0
        )
          throw new Error('invalid root model or output limit');
        payload.max_tokens = Math.min(payload.max_tokens, this.maxTokens);
        body = JSON.stringify(payload);
        const { prefix, tokens } = inputBound(body, this.previous);
        const amount =
          (tokens * this.inputPrice + payload.max_tokens * this.outputPrice) /
          1e6;
        if (this.reported + this.reserved + amount > this.limit)
          throw new Error(
            `root cost cap: $${this.limit} would be exceeded before send`,
          );
        this.reserved += amount;
        pending = { amount, prefix };
      } catch (error) {
        return this.stop(`Root request refused: ${String(error)}`);
      }
      const headers = new Headers(init?.headers);
      headers.delete('content-length');
      return this.transport(url, { ...init, headers, redirect: 'error', body });
    };
    return {
      fetch,
      finish: ({ stopReason, usage }: Receipt) => {
        if (stopReason === 'length') {
          this.stopped = true;
          this.breach('root reached max_tokens');
        }
        if (!pending || stopReason === 'error' || stopReason === 'aborted')
          return;
        const { input, cacheRead, cacheWrite, cost } = usage;
        const tokens = input + cacheRead + cacheWrite;
        if (
          !Number.isSafeInteger(tokens) ||
          tokens <= 0 ||
          !Number.isFinite(cost.total) ||
          cost.total <= 0
        )
          return;
        this.reserved -= pending.amount;
        this.reported += cost.total;
        this.previous = { ...pending.prefix, tokens };
        pending = undefined;
      },
    };
  }
}

/** Bind the disposable runtime, not global fetch or the child provider. Pi's
 * before_provider_request catches errors and is above its HTTP retry loop. */
export function bindRootBudget(runtime: ModelRuntime, budget: RootBudget) {
  const stream = runtime.streamSimple.bind(runtime);
  runtime.streamSimple = (model, context, options) => {
    if (model.provider !== 'anthropic' || model.api !== 'anthropic-messages')
      throw new Error('Expected an Anthropic Messages root');
    const request = budget.request();
    const response = stream(model, context, {
      ...options,
      cacheRetention: 'short',
      disableContinuation: true,
      fetch: request.fetch,
    });
    void response.result().then(request.finish);
    return response;
  };
  // The SDK's agent loop and summaries use streamSimple. Refuse other entry
  // points rather than sending a raw request without a reservation.
  runtime.stream = () => {
    throw new Error('Unbudgeted root stream disabled');
  };
}
