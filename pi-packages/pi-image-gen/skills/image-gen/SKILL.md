---
name: image-gen
description: "Generate or edit images with the image_generate tool: photos, illustrations, textures, sprites, product/UI mockups, concept art, native GIF animation, editable SVG output where supported, icons, logos, diagrams, or image-to-image edits. For assets that could be repo-native SVG/vector/CSS/canvas, treat that format as a preference when editability or exact integration matters—not as a prohibition on image generation."
---

<!-- Modified by thoth-agents; see NOTICE for upstream provenance. -->

# Image generation

This skill guides `image_generate` requests from `@thoth-agents/pi-image-gen`. The primary pair is configured by `pi-image-gen.default: { provider, model }` (legacy `defaultProvider`/`defaultModel` also work). The tool does not accept arbitrary model/provider arguments. Run `/image-gen list` to see the default, configured fallback pairs and available authentication routes; use `/image-gen use <provider> <model>` to update the default and refresh the schema. Current config schema is `version: 2` inside `pi-image-gen` (not the package version). Legacy settings remain readable. For an explicit migration request, preview with `/image-gen migrate --dry-run`, then apply `/image-gen migrate`; `--scope global|agent|project|all` selects files. Migration preserves raw scopes/placeholders, backs up changed files, removes obsolete default keys and refuses ambiguous or unsupported configurations. Do not run migration merely to generate an image or downgrade a future config version.

## Disabled state

If `pi-image-gen.enabled` is `false`, generation tools are inactive or omitted. Do not retry or emulate generation; ask the user to set `enabled: true` (or omit it) and run `/image-gen reload`.

## When to use

- A brand-new bitmap image: concept art, product shot, cover, website hero, texture, sprite.
- A new image guided by one or more reference images (style, composition, mood, subject).
- Editing an existing image: inpainting, background replacement, object removal, lighting or weather changes, compositing, style transfer, character preservation.
- Several assets or variants for one task.
- A looping animation or an editable vector asset when the active model advertises native `gif` or `svg` output.

## Native animation and vector output

GPT Image 2.6 on the OpenAI Images API can return an animated GIF or an editable SVG instead of a raster still. These are generation-only formats: they do not accept reference images or masks, and they do not apply to edits.

- GIF: use `outputFormat: "gif"` and describe the subject, motion, and desired loop. `frameCount` is 2–16 (default 9) and `frameDurationMs` defaults to 200 ms with a 20 ms floor. Do not combine GIF with `outputCompression`. The saved `.gif` keeps the complete animation; the 20 MB saved-output ceiling still applies.
- SVG: use `outputFormat: "svg"` with `n: 1`. The result is static vector XML with editable paths, shapes, and colors — not a raster wrapped in SVG. Supply `svgModel` (and optionally `svgReasoningEffort`) only when the account has SVG model selection enabled; otherwise omit both. SVG cannot be used as an edit input, and saved SVGs are not rasterized for inline preview.
- Both features are account-gated (GIF preview access, SVG model selection). If the provider rejects the request, report its error; do not silently change format or model.

## Choosing image generation vs repo-native assets

Repo-native SVG/vector/CSS/canvas is a preference in the cases below, not a hard restriction. If the user asks to generate an icon, logo, diagram, or UI graphic as an image, use `image_generate`.

Prefer editing or writing the native source when:

- Extending or matching an existing SVG/vector icon set, logo system, or illustration library in the repo.
- The asset is a simple shape, diagram, wireframe, or icon and deterministic, editable code-native output matters.
- The source already exists in an editable native format and only needs a small project-local change.
- The user clearly wants deterministic code-native output rather than a generated bitmap.

## Two questions before every call

1. **Intent — generate or edit?**
   - No `image`, or `image` entries used only as style/composition/mood references → **generate**.
   - Modify an existing image while preserving most of it → **edit** (pass that image).
   - When unsure, assume the user wants a new image unless they clearly ask to change an existing one.
2. **Strategy — one asset or many?**
   - `n` produces **variants of ONE prompt**, not distinct assets.
   - For several *different* assets, make **one `image_generate` call per asset**, each with its own prompt. Do not raise `n` to cover distinct subjects.

## Fallback and explicit comparison

- Ordinary generation uses `image_generate`. Configured `fallback` routes are tried in order only for a missing/unusable credential before generation or explicit generation HTTP 401/404/429. Do not automatically repeat a failed request after timeout, network loss, cancellation, policy refusal or output/storage failure; the provider may already have consumed quota.

- Comparison takes the same `prompt` and optional `image` references, `filename`, and `outputDir`, using each model's native defaults. Report each labeled success/failure and its own cost when known. Different models may return different dimensions. Never turn an ordinary image request into a comparison.
- Explicit controls are never silently dropped for fallback compatibility. If a fallback cannot honor a mask, size or other supplied control, explain the incompatibility rather than stripping it and generating again.
- Native previews are display copies. Use saved originals for edits and exact-pixel inspection.

## Prompt structure

Order the prompt as: **scene/backdrop → subject → key details → constraints → intended use.** For complex requests, use short labeled lines instead of one long paragraph:

```text
Use case: <e.g. product-mockup, ui-mockup, illustration, photorealistic, concept-art>
Asset type: <where the asset will be used>
Primary request: <the main ask>
Input images: <Image 1: role; Image 2: role>   (only when passing `image`)
Scene/backdrop: <environment>
Subject: <main subject>
Style/medium: <photo / illustration / 3D / etc.>
Composition/framing: <wide / close / top-down; placement; negative space if needed>
Lighting/mood: <lighting + mood>
Color palette: <palette notes>
Text (verbatim): "<exact text>"
Constraints: <must keep / must avoid>
```

## Specificity policy

- If the user's prompt is already **specific and detailed**, normalize it into a clean spec — do not add creative requirements it didn't ask for.
- If the prompt is **generic**, add tasteful detail only when it materially improves output.

Allowed augmentation: composition/framing cues, polish-level or intended-use hints, practical layout guidance, reasonable scene concreteness. Do **not** add: extra characters/props not implied, brand palettes/slogans/story beats not implied, or arbitrary left/right placement the layout doesn't support.

## Text inside images

- Put literal text in quotes or ALL CAPS; specify typography (style, size, color, placement).
- Spell uncommon words letter-by-letter when accuracy matters; require verbatim rendering.
- Where the model exposes a quality knob, use a higher `quality` for small text, dense infographics, legends, axes, and multi-font layouts.

## Editing and multi-image conditioning

- Label every input image by index and role: `Image 1: edit target`, `Image 2: style reference`. Do not assume every provided image is an edit target.
- For edits, state invariants explicitly — `change only X; keep Y unchanged` — and **repeat them on every iteration** to reduce drift.
- For compositing, describe how images interact: `place the subject from Image 2 into Image 1; match lighting, perspective, and scale`.
- To iterate on a previous result, pass its saved file path back as `image`.
- Reference images must be a **file path** (absolute or relative to cwd) or an **http(s) URL**. Base64 and `data:` URIs are rejected — write bytes to a file first.

## Iterate deliberately

Start from a clean base prompt, then make **one targeted change at a time** and re-check subject, style, composition, text accuracy, and invariants. Prefer a single focused follow-up over rewriting the whole prompt.

## Parameters

- `prompt` (required) — what to draw or how to edit.
- Meta Muse Image authentication — use the explicit `meta-subscription` route after `/login meta` from `pi-meta-oauth`, or `meta-api` with `META_API_KEY` (`MODEL_API_KEY` remains a legacy fallback). In a legacy model-only config, an active login takes precedence. An individual route never silently swaps authentication; only explicitly configured fallback pairs can authorize another route. Custom or overridden endpoints never receive the Pi login credential.
- Azure OpenAI — select `azure-openai-api` with the Azure image deployment name. Configure `providers.azure-openai.baseUrl` as the resource root or `/openai/v1` (local `AZURE_OPENAI_ENDPOINT` is the fallback). Credentials come from `providers.azure-openai.apiKey` first, then `AZURE_OPENAI_API_KEY`; no public OpenAI key or Pi login fallback is used. The route shares OpenAI generation/edit controls with PNG/JPEG output (not WebP), uses the Azure `api-key` header and v1 preview endpoints, and rejects credential redirects. Arbitrary deployment names receive common GPT Image control advice; catalog-named deployments receive model-specific profiles.
- Microsoft MAI (Azure) — select `mai-api` with the Azure deployment name. Configure `providers.mai.baseUrl` as the resource root or `/mai/v1`. Credentials come from `providers.mai.apiKey` first, then local `AZURE_MAI_API_KEY`; no Pi login is used. Current documented MAI 2.5/2.6/2.7 deployments support up to five PNG/JPEG edit inputs and return PNG. Omit `size` with references: MAI edits have no size control. Generation dimensions must each be at least 768; total pixels are capped at 1,048,576 for 2.5 and 2,359,296 for 2.6. Microsoft publishes no 2.7 ceiling, so let Azure validate its limits. Arbitrary deployment names do not identify their version. Do not request quality, masks, or multiple variants; PNG does not imply alpha support. Only MAI 2.7 exposes `background: "transparent"`.
- Stability AI — `stability-api` keeps working with `STABILITY_API_KEY` until the provider transitions every image/3D endpoint to Comfy on **2026-12-10**. `/image-gen list` marks the five catalogued models `retiring`. Do not expect the old key to work at Comfy.
- Comfy — select `comfy-api` with any of the same five Stability model ids. Set `COMFY_API_KEY` (or `providers.comfy.apiKey`). The base URL defaults to `https://stability.comfy.org`, uses Bearer auth, sends `samples=1`, and only calls the three supported generation paths (`core`, `ultra`, `sd3`). Stability credits do not transfer.
- Ideogram — select `ideogram-api` with `ideogram-4-6`. Credentials come from `providers.ideogram.apiKey` first, then `IDEOGRAM_API_KEY`, and are sent in the documented `Api-Key` header. Generation accepts up to five source images; a mask switches to precise edit, which keeps the first image's size and rejects `size`. Results return synchronously unless `asyncMode: true`, which submits and polls the returned `generation_id`.
- MiniMax H3-Image — select `minimax-api` with `MiniMax-H3-Image` or `MiniMax-H3-Image-Highspeed`. Use `aspectRatio` plus `imageSize` (`1K`/`2K`/`4K`); do not pass a pixel `size`. Edits accept one to sixteen reference images; masked edits and transparent backgrounds are not supported. The route is synchronous and accepts up to `n: 10`.
- Kling Image 4.0 — select `kling-api` with `kling-image-4.0`. Credentials come from `providers.kling.apiKey` first, then `KLING_API_KEY`; the base URL defaults to the documented global host `https://api-singapore.klingai.com` and requests use Bearer auth. Use `aspectRatio` (nine values including `auto`) plus `imageSize` (`2k`/`4k`/`8k`); do not pass a pixel `size`. `n` is 1–9. `seriesMaxImages` switches to `result_type: "series"` with `series_amount` 2–10 and cannot be combined with `n`, which Kling ignores in series mode. Every request submits a task and polls `GET /tasks?task_ids=`. The separate long-image endpoint is not exposed. Kling keeps result URLs for 30 days; the saved file is the permanent copy, and 4K/8K jobs may need a longer `requestTimeoutMs`.
- Together AI — select `together-api` with `together/<model-id>` (for example `together/black-forest-labs/FLUX.2-dev`). Credentials come from `providers.together.apiKey` first, then `TOGETHER_API_KEY`. The route maps `size` onto Together's documented `height`/`width`, `responseFormat: "b64_json"` onto `response_format: "base64"`, and forwards `seed`, `negativePrompt`, and `outputFormat` (`png`/`jpeg`). Reference images must be public URLs (`image_url` for one, `reference_images` for several); there is no upload endpoint. Together resells other vendors' models, so prefer the owner's route or OpenRouter when model-specific controls matter.
- Krea 3 — select `krea-api` with `krea-3`. Credentials come from `providers.krea.apiKey` first, then `KREA_API_KEY`; the base URL is `https://api.krea.ai`. Use `aspectRatio` (ten fixed ratios, no `auto`) plus `imageSize` (`1K`/`2K`/`4K`); do not pass a pixel `size`. `thinkingMode` selects `fast`, `high`, or `ultra`; `ultra` always returns 2K, rejects negative prompts, and needs a Max-or-above plan, so those combinations are rejected before the request. Up to eight references; one image per request, so there is no `n`. Every request returns a `job_id` and polls `GET /jobs/{job_id}`. Bounding-box `regions` and `regional_edit` are not exposed. OpenRouter's `krea/k3-edit` serves the same model with a catalog entry that advertises only 1K/2K, aspect ratio, and seed, so prefer `krea-api` when thinking modes or 4K matter.
- Cloudflare Workers AI — select `cloudflare-api` with `@cf/black-forest-labs/flux-1-schnell`. Set `providers.cloudflare.baseUrl` to the account `/ai/run` endpoint, `apiKey` to a Workers AI token, and `headers` to `{ "cf-aig-gateway-id": "..." }`. Only prompt and seed are forwarded; size and edit controls are rejected.
- `image` — array of reference/target image paths or URLs. Extension-wide safety ceilings are 16 images, 20MB per input, and 128MB combined; providers may be stricter.
- `n` — model-specific variants of one prompt (default 1; universal extension maximum 10, with the schema description naming any lower active ceiling, such as 6 for Qwen, 8 for Ideogram, or 9 for Kling). It is hidden for models such as Seedream, Krea, Meta Muse Image, and Microsoft MAI that return one image per request; direct calls requesting more than one are rejected.
- `resize` — optional `{ width, height, fit?: "contain" | "cover" }` for exact local output dimensions, separate from provider size controls. Dimensions are 1–8192, at most 40 million pixels. Still JPEG/PNG/WebP inputs produce a PNG copy. `contain` (default) pads transparently without cropping; `cover` explicitly crops. The original stays at `originalPath`. If `resizeError` is present, report the failure and saved original; never regenerate paid output automatically.
- `size` — e.g. `"1024x1024"`. Provider-specific; some models require a minimum (Seedream 5.0 Lite/4.5 need 2K+, so `1024x1024` fails there). Meta Muse Image accepts a free-form size; official examples include `1024x1024`, `1536x1024`, and `1024x1536`. Gemini's tiny tier literal is `512`, not `512px`. Ideogram accepts `auto`, `auto_2k`, `auto_4k`, `source`, or exact `WIDTHxHEIGHT`. FLUX.3 accepts width/height or `768sq`/`1k`/`1.5k`/`2k`/`4k` (and `match_input` on `flux-3-image`).
- `quality` — model-specific. GPT Image 2, GPT Image 2.6, and the verified Codex route expose `"low"` / `"medium"` / `"high"` / `"auto"`; OpenAI API models `gpt-image-2.5-flare` and `gpt-image-2.5-sunburst` also expose `"xhigh"` and `"max"`. This parameter is **provider-conditional**: it exists in the tool schema for a built-in gpt-image route, including Azure OpenAI image deployments. It is absent for Gemini, DashScope/Qwen, Ark/Seedream, Meta Muse Image, Microsoft MAI, Ideogram, MiniMax, non-gpt-image routes, and custom providers unless their model explicitly declares `capabilities.qualityValues` on an adapter that forwards quality. If you don't see `quality`, do not try to force it.
- `outputFormat`, `background`, `outputCompression` — model-aware web-asset controls for verified OpenAI API, Seedream 5.x, MAI 2.7, BFL FLUX, Stability/Comfy, Ideogram, MiniMax, Recraft, and discovered OpenRouter routes. Transparent output requires PNG or WebP; compression is for JPEG/WebP. On GPT Image 2.6, `outputFormat` also accepts `gif` and `svg` (generation-only, as above). Recraft vector models return native SVG. FLUX.3 Klein accepts `png`/`jpeg`; FLUX.3 Image exposes no output-format knob.
- `complexity` — GPT Image 2.6 planning effort (`low`/`medium`/`high`, default `high`), independent of `quality`. Use low for focused edits; medium/high for dense text or complex layouts. For SVG it controls the reference image, not the SVG author.
- `frameCount`, `frameDurationMs` — native GIF controls only. They require `outputFormat: "gif"`.
- `svgModel`, `svgReasoningEffort` — SVG author controls. They require `outputFormat: "svg"` and an account with SVG model selection; `svgReasoningEffort` also requires `svgModel`.
- `markup` — transparent annotation PNG for markup-guided edits on GPT Image 2.5/2.6. It applies to the first `image`, requires an edit target, and cannot be combined with `mask`.
- `mask` — precise edit mask for verified OpenAI API, Ideogram, and Recraft models. It requires at least one `image` edit target; use a transparent mask region for the area to replace. Ideogram's masked precise edit keeps the first image's size.
- `negativePrompt`, `seed`, `promptEnhance`, `watermark` — provider-native controls shown only when the active model advertises them. Seeds improve reproducibility but do not guarantee identical bytes. Krea exposes `seed` and `negativePrompt`; Kling exposes `watermark`.
- `thinkingMode` — provider planning effort for the model that interprets the request before generating. Krea exposes `fast`/`high`/`ultra`. It appears only for models whose capability contract declares a thinking-mode vocabulary, and it is not the same control as Gemini `thinkingLevel` or DashScope `enableThinking`.
- `enableThinking` — DashScope Qwen/Wan request control only. It is not exposed for Gemini.
- `thinkingLevel`, `includeThoughts`, `searchGrounding`, `imageSearchGrounding` — Gemini `generateContent` controls. Thinking levels follow the model table (`minimal`/`medium`/`high` for Nano Banana 2.1; `minimal`/`high` for 3.1 Flash models). `imageSearchGrounding` alone also enables the documented Google Search tool. Thought parts are skipped when saving; only the final image is stored.
- `asyncMode`, `sequentialMaxImages` — `asyncMode` submits through a provider async task endpoint and polls: Alibaba Wan's `/tasks/{task_id}`, or Ideogram's `/v2/generations/{generation_id}`. `sequentialMaxImages` is Alibaba Wan image-set mode. The sync path remains the default.
- `resolutionLevel`, `promptReasoner` — Adobe Firefly Image5 controls (`1MP`/`2.4MP`/`4MP`, and `speed`/`quality`).
- `strength` — image-to-image influence for Stability/Comfy SD3 and Recraft image editing.
- Gemini Nano Banana 3 (`gemini-nano-banana-3`) supports `background: "transparent"` for native RGBA PNGs, `"opaque"` to force an opaque background, and `"auto"` (the default). Omit `outputFormat`: transparent output is automatically PNG. Nano Banana 3 accepts an explicit `outputFormat: "png"` only with `background: "transparent"`; it does not expose an output-format control.
- `operation`, `styleId`, `styleReferenceUrls`, `styleMatch`, `textLayout`, `colorControls`, `backgroundColor` — Recraft dedicated REST controls. They appear only on models whose official contract supports them; omit `operation` to infer generation, image-to-image, or inpaint from the supplied inputs.
- `responseFormat` — OpenRouter, Recraft, and Together. `b64_json` returns inline bytes; `url` requests a temporary download link. OpenRouter expiry is reported as `metadata.expiresAt`. Both response shapes are parsed.
- `seriesMaxImages` — coordinated related-image series, distinct from independent `n` variants: legacy Seedream models and Kling Image 4.0. On Kling it selects `result_type: "series"` with `series_amount` and must not be combined with `n`.
- `layerDecomposition`, `layerMaxImages`, `layerTextRecognition` — Seedream 5.x layer controls. Decomposition requires exactly one input image. `layerMaxImages` is a 5.5-only request control, provider-verified as 2–100 including the base. 5.0 Pro/Flash do not expose that control, but their documented layer batches may contain up to 17 outputs (one base plus 16 layers); rich OCR is 5.5 only. Complete layer batches above the ordinary 10-image ceiling are admitted up to those provider-verified caps. Layer mode cannot be combined with `background`; layers are saved in provider order.
- Current built-in catalog examples include Gemini `gemini-nano-banana-2.1`, Qwen `qwen-image-2.1-pro`/`turbo`, Seedream `doubao-seedream-5-5-261028`/`5-0-flash-260915`, MAI `MAI-Image-2.7`/`Flash`, Alibaba `wan2.7-image-pro`/`z-image-turbo`, FLUX.2 `flux-2-pro`/`flex`/`max`, FLUX.3 `flux-3-image`/`flux-3-image-klein`, Firefly `firefly-image5`, Stability `stable-image-core`/`sd3.5-large` (retiring 2026-12-10), Comfy's same Stability model ids, Ideogram `ideogram-4-6`, MiniMax `MiniMax-H3-Image`/`Highspeed`, Kling `kling-image-4.0`, Krea `krea-3`, Cloudflare `@cf/black-forest-labs/flux-1-schnell`, and Recraft V4.1/V4/V3/V2 raster and vector models. Provider lifecycle notes appear in `/image-gen list`.
- Generation reports safe progress phases and is bounded by the configured request timeout. Result details can include duration, dimensions, request id, signed-URL expiry (`expiresAt`), usage, and cost when available.
- `filename` — output filename prefix (no extension). Reusing a name does not overwrite an earlier file — a sibling `-v2` is written instead.
- `outputDir` — override the configured output dir for this call.

## Reporting results

The tool result already contains a copy-pasteable markdown line per image (`![alt](/abs/path.png)`). Render each generated image inline in your reply so the UI can display it — do not paste the bare path. Always report the final saved path(s).
