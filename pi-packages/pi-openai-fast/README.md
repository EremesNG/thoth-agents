# @thoth-agents/pi-openai-fast

Pi extension that adds `-fast` and eligible `-ultrafast` variants of OpenAI models
served through the Responses APIs.

For each physical model whose `api` is `openai-responses` or
`openai-codex-responses` and whose provider has credentials, the extension lists `<provider>/<id>-fast` inside the
same provider. This covers the built-in `openai` and `openai-codex` providers and
providers added by other extensions (for example `openai-codex-2`), without naming
any of them. Selecting a fast variant sends the request to the physical
`<provider>/<id>` with that provider's own credentials and `service_tier: "priority"`.
For `gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6-astra`, and `gpt-6.1-sol`, the extension
also lists `<provider>/<id>-ultrafast`, which requests `service_tier: "ultrafast"`.

## Install

Install manually; the Thoth installer does not manage this extension.

```sh
pi install npm:@thoth-agents/pi-openai-fast
```

Requires Pi `>=1.5.0` and Node `>=22.19.0`.

## How it works

- On every `session_start` (startup, reload, new, resume, fork) the extension reads
  the model registry and registers Pi virtual models for the eligible variants.
  The sync is idempotent and unregisters only variants it registered that are no
  longer eligible: the base model disappeared, moved to an unsupported API, its
  provider lost its credentials, or a physical model now occupies the variant ID.
- Providers without credentials are skipped because each registration makes Pi
  refresh its whole model catalog. After `/login` to a new provider, run `/reload`
  or start a new session to get its variants.
- A variant mirrors its base model's name (suffixed ` (fast)` or ` (ultrafast)`),
  thinking levels, context window, max tokens and input types.
- Pi calls the variant's `route()` for each agent-loop request. It resolves the
  base model from the registry at request time and returns it with the requested
  thinking level (clamped to what the base supports). A missing base model raises
  a clear error.
- Routes for reasons `user`, `continuation` and `retry` arm a one-shot token. The
  next `before_provider_request` adds the requested tier to a shallow copy of the
  payload only when `payload.model` equals the routed base ID. Any payload
  consumes the token; aborts, errors and agent end also clear it.
- The extension never calls `registerProvider`; existing providers, catalogs, oauth
  and model refresh callbacks are untouched.

## Limits

- Models are discovered dynamically. Ultrafast eligibility is limited to the
  four model IDs above; there is no configuration.
- `direct` requests (compaction summaries, extension calls) and requests for other
  models chosen by other packages (for example a compaction-model package) keep the
  standard tier, even when they use the same base model.
- Variants and cost correction also work in `pi-subagents` children
  when this package is enabled for lifecycle passthrough.
- Priority entitlement and latency are decided by the provider. An unsupported tier
  surfaces as a normal provider error.
- Models whose ID already ends in `-fast` are skipped. Variant IDs never replace
  existing physical model IDs.

**Known limitation (Pi 1.7.0):** The pre-request hook exposes only the payload.
If another package sends a request for the same model ID while a foreground
`-fast` or `-ultrafast` route is armed, that request can receive the tier and
leave the foreground request at Standard. This predates Ultrafast for `-fast`.
A fix requires an upstream request-scoped hook.

## Pricing

For variant requests, the displayed cost uses the response's reported tier:
`priority` or `fast` uses Fast pricing, `ultrafast` uses Ultrafast pricing, and
any other explicit value uses Standard, except that `openai-codex-responses`
reports of `default` use Fast pricing when the requested tier was `priority`.
If no tier is reported, the extension uses the requested tier. Provider-reported
totals are left unchanged. Codex subscription costs are API-equivalent
estimates, not charges or credit usage.

Fast is ×2 Standard (×2.5 for `gpt-5.5`). For `gpt-6.2-astra` and `gpt-6.2-sol`,
Ultrafast is ×3 Standard before March 1, 2027 at midnight Pacific time, and ×6
from that point on. For `gpt-6-astra` and `gpt-6.1-sol`, Ultrafast is always ×6.
The multiplier scales Pi's Standard estimate, including its long-context rates.

## Development

From the workspace root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @thoth-agents/pi-openai-fast run typecheck
pnpm --filter @thoth-agents/pi-openai-fast run test
```

## Credits

The idea of a priority-tier fast model for Codex is inspired by
[`2h2d-co/pi-openai-codex-fast`](https://github.com/2h2d-co/pi-openai-codex-fast)
(MIT, commit `b2258b0bc9e2c03fd40d51143530882917aabb00`). This package is a new
implementation, not a fork, and uses Pi virtual models instead of a separate
provider.

## License

MIT
