# @thoth-agents/pi-image-gen

Generate or edit images in Pi with `image_generate`, or enable
`sprite_generate` to split a generated sprite sheet into frames and animation.
Both skills ship with the extension. The standalone `pi-image-gen-mcp` bin
makes the same generation tools available to MCP clients over stdio.

This package is a fork of [`pi-image-gen`][upstream] by
[abhishek944](https://github.com/abhishek944), from the
[astack](https://github.com/abhishek944/astack) repository, licensed under
Apache-2.0. See [Upstream sync policy](#upstream-sync-policy) for what changed.

## Install (optional)

The thoth-agents installer does not manage this package; install it with Pi:

```sh
pi install npm:@thoth-agents/pi-image-gen
```

To try the workspace version, run `pnpm run build` at the repository root and
`pi install ./pi-packages/pi-image-gen`. Restart Pi after installing.

## Configure and use

Run `/image-gen setup` in a trusted project to pick a provider/model, and
`/image-gen list` to see the active route and supported options. Use
`/image-gen doctor` to diagnose configuration problems or
`/image-gen generate <prompt>` for direct generation. Run `/image-gen reload`
after editing settings; `/image-gen migrate --dry-run` previews legacy
configuration migration.

### Thoth theme

With `@thoth-agents/pi-thoth-theme` active, tool calls and results use its card
frame, status footer and collapsed-row density; without it they use the native Pi
tool colors. Inline image previews are unchanged. In an interactive session
`/image-gen list`, `doctor` and the setup picker use the host theme and mark each
model as `catalog` or `discovered`; plain text remains the fallback.

### Model discovery

`setup` and `list` start with the bundled catalog. With an API key and the
standard provider URL, they add models marked `(discovered)` from Gemini's
paginated model list and OpenRouter's image model list. Gemini identifies
candidates by `image` or `nano-banana` in the ID; this is a heuristic, not a
provider guarantee. Discovered models use generic controls. Setup saves a
provider-qualified model ID that still works after reload even when live
discovery is unavailable. To select one manually, use the qualified form, e.g.
`/image-gen use gemini-api gemini/<model-id>`.

Successful lists are cached in memory for 10 minutes per provider and
credential. Each lookup has a five-second deadline. Missing credentials, a
changed base URL, or a request failure leaves the catalog available and shows
a diagnostic. Discovery sends credentials only to the official Gemini and
OpenRouter HTTPS endpoints and does not follow redirects. Set
`pi-image-gen.modelDiscovery` to `false` to use only the catalog, or set
`pi-image-gen.openRouterDiscovery` to `false` to disable just OpenRouter
model and capability discovery. Neither setting disables generation.

The bundled [Gemini Nano Banana 3 model][gemini-nano-banana-3] requires a paid
Gemini API tier and accepts `1K`, `2K`, `4K`, and `8K` output sizes. Use
`background: "transparent"` for native RGBA PNGs or `background: "opaque"` to
force an opaque background. Omit `background` or use `"auto"` to let Gemini
choose. Leave `outputFormat` unset; Gemini selects the encoding. Large images
still use the existing output byte limit, and an 8K original may exceed the local
resize limit. If generation times out at 8K, increase `requestTimeoutMs` (Google
recommends at least `300000` ms for large images at high thinking levels).

### Pi image models

On Pi 1.11 or later, the default route can be any image model in Pi's own
registry, including [image models declared in `models.json`][pi-image-models].
Name Pi's provider and model ID:

```json
{
  "pi-image-gen": {
    "default": { "provider": "studio", "model": "vendor/art" }
  }
}
```

The legacy `"defaultModel": "studio/vendor/art"` form works too. Pi supplies the
endpoint and credentials; the plugin handles reference images and saves the
output. The tool offers `size` (such as `2K`) and `aspectRatio`, and hides
`image` for text-only models. `n`, `quality` and `imageSize` are not available.

Plugin configuration has priority: a custom provider or model with that name, or
a built-in provider with a key in settings or the environment. A failed Pi
request never moves to another provider, even with `fallback` configured. After
editing `models.json`, open `/model` so Pi reloads it, then run
`/image-gen reload`. The MCP server has no Pi registry and does not support
these models.

### Settings and outputs

Pi reads `pi-image-gen` settings from `~/.pi/agent/settings.json`, the active
agent config directory (if different), and trusted project `.pi/settings.json`
in that order. Put credentials in user or agent settings, or in the
provider's environment variable. The example uses Gemini's `GEMINI_API_KEY`:

```json
{
  "pi-image-gen": {
    "version": 2,
    "default": { "provider": "gemini-api", "model": "gemini-2.5-flash-image" },
    "spriteGeneration": { "enabled": true }
  }
}
```

Image and sprite outputs default to `var/pi-image-gen/images` and
`var/pi-image-gen/sprites`, relative to the working directory. Image reference
paths must stay inside the working directory; public HTTP(S) reference
URLs are also supported. Generation may incur provider charges. See the
[image skill](skills/image-gen/SKILL.md), [sprite skill](skills/sprite-gen/SKILL.md)
and upstream's pinned [provider configuration examples][upstream] for details.

### MCP

Set your MCP client's stdio command to `pi-image-gen-mcp` after installing the
package on the executable path, or run `node <installed-package>/dist/mcp-cli.mjs`.
The server reads user/agent configuration and ignores project settings. It
resolves relative inputs and outputs against its working directory and does not
accept credentials from MCP callers. `sprite_generate` is only listed when
`pi-image-gen.spriteGeneration.enabled` is `true`.

## Upstream sync policy

Sync base: [astack `33a1cf4d` (`packages/pi-image-gen`, v0.14.0)][upstream].
The fork is modified and uses independent version numbers. Monitor upstream and
port changes selectively against that base; preserve retained source paths, put
Thoth additions in separate modules and record ports under Unreleased in
[CHANGELOG.md](CHANGELOG.md). [UPSTREAM-CHANGELOG.md](UPSTREAM-CHANGELOG.md)
records the imported history. When changing bundle dependencies, update
[BUNDLED_DEPENDENCY_LICENSES.txt](BUNDLED_DEPENDENCY_LICENSES.txt) for any
new or changed inlined dependency.

### Differences from upstream

- Removed `image_search`, `image_search_compare`, `/image-search` and
  `pi-image-search.*`; removed `image_compare`, `/image-gen compare` and
  `pi-image-gen.compare`.
- Removed the durable and public library exports, including the core barrel,
  and the upstream skill evals.
- Kept all generation providers, custom routes, both generation skills, and the
  setting-gated sprite tool. The MCP executable exposes generation only.
- Added image models from Pi's registry as default routes.
- Added Nano Banana 3 to the Gemini catalog and combined the static catalog
  with bounded live Gemini and OpenRouter discovery in Pi.
- Replaced `@amaster.ai/pi-shared` with local settings and DNS-pinned HTTP
  helpers; reused the retained bounded response reader. Pi loads one extension
  bundle via its host aliases; the standalone MCP bundle inlines its SDK and
  schema dependencies. `sharp` is an external runtime dependency in both builds
  so it can load native binaries for the target platform.

Licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

[upstream]: https://github.com/abhishek944/astack/tree/33a1cf4d512bd15c8da43441da6b87a69ea52b6c/packages/pi-image-gen
[pi-image-models]: https://pi.dev/docs/latest/models#declare-decision-and-image-models
[gemini-nano-banana-3]: https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3
