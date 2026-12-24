// Modified by thoth-agents; see NOTICE for upstream provenance.
import { constants as fsConstants } from 'node:fs';
import { access, lstat, stat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { isProjectTrusted } from './thoth/settings.js';
import { StringEnum } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type, type TObject } from 'typebox';
import {
  capabilitiesForApi,
  capabilitySizeDescription,
  fixedTransparentOutputFormat,
  genericCapabilitiesForApi,
  hasAspectRatioKnob,
  MAX_GIF_FRAMES,
  MIN_GIF_FRAMES,
  MIN_GIF_FRAME_DURATION_MS,
  referenceImageDescription,
  SVG_REASONING_EFFORTS,
} from './capabilities.js';
import {
  canonicalProviderRouteId,
  configuredImageRoutes,
  IMAGE_CONFIG_VERSION,
  isImageGenerationEnabled,
  normalizeImageGenSettings,
  isReservedProviderRouteId,
  listProviderRoutes,
  loadImageGenSettings,
  resolveModel,
} from './config.js';
import { errorMessageForUser, toLogSummary } from './errors.js';
import { generateImage } from './generate.js';
import { routeProviderLabel } from './thoth/pi-registry.js';
import { imageResizeSchema } from './resize-schema.js';
import { formatAccounting } from './format-accounting.js';
import { MAX_GENERATED_IMAGES, MAX_REFERENCE_IMAGE_INPUTS } from './image-input.js';
import { buildImagePreviews } from './image-preview.js';
import { discoverOpenRouterCapabilities } from './openrouter-discovery.js';
import { loadProviderModelRows, supportsLiveModelDiscovery } from './thoth/model-rows.js';
import { createImageToolRenderers } from './thoth/render.js';
import { createCommandStyle, themeFromContext } from './thoth/ui.js';
import {
  publishToolDefinitions,
  type ToolDefinitionHandle,
  type ToolDefinitionLike,
} from '@thoth-agents/pi-core';
import { DEFAULT_IMAGE_OUTPUT_DIR } from './output-defaults.js';
import { canUseMetaOAuth } from './providers/meta.js';
import { SettingsWriteError, updateProjectImageGenSettings } from './settings-write.js';
import { migrateImageGenSettings, type MigrationScope } from './settings-migrate.js';
import { formatSpriteToolResult, spriteProgressMessage } from './sprite/format.js';
import { runSpritePipeline } from './sprite/pipeline.js';
import { buildSpriteGuidelines, buildSpriteToolParameters } from './sprite/schema.js';
import { normalizeSpriteSettings } from './sprite/settings.js';
import type { SpriteGenerateParams } from './sprite/types.js';
import type {
  ApiStyle,
  GenerateImageParams,
  ImageGenResult,
  ImageGenSettings,
  ImageModelCapabilities,
  ImageModelRegistry,
} from './types.js';

export { loadImageGenSettings, resolveModel } from './config.js';
export { errorMessageForUser, toLogSummary } from './errors.js';
export { generateImage } from './generate.js';
export type { GenerateImageParams, ImageGenSettings } from './types.js';
export { runSpritePipeline } from './sprite/pipeline.js';
export { normalizeSpriteSettings } from './sprite/settings.js';
export { buildSpriteToolParameters } from './sprite/schema.js';
export { formatSpriteToolResult } from './sprite/format.js';
export type { SpriteGenerateParams, SpriteGenerateResult, SpriteGenerationSettings, SpriteValidationIssue } from './sprite/types.js';

const SPRITE_TOOL = 'sprite_generate';
const GENERATION_TOOLS: readonly string[] = ['image_generate', SPRITE_TOOL];

/**
 * Quality levels advertised for providers whose `quality` vocabulary we have
 * verified: the built-in OpenAI gpt-image and OpenRouter image APIs. This is
 * deliberately NOT applied by wire format — a custom OpenAI-compatible provider
 * may use a different vocabulary (e.g. DALL·E 3 uses "standard"/"hd") or none at
 * all, so matching `api: "openai"` does not imply these values. See
 * {@link resolveImageToolCapabilities}.
 */
export const QUALITY_VALUES = ['low', 'medium', 'high', 'auto'] as const;

/** Provider-derived shape decisions for the `image_generate` schema. */
export interface ImageToolCapabilities {
  /** Active provider wire format, or null when the default model is unset/unresolvable. */
  api: ApiStyle | null;
  /** Allowed `quality` enum values, or null to omit `quality` from the schema entirely. */
  quality: readonly string[] | null;
  /**
   * Active model's capability contract — drives which of size/aspectRatio/
   * imageSize/n appear and with what enums, patterns, and descriptions. Null
   * (unset/unresolvable model, or a custom model with no contract) yields the
   * fully-generic fallback schema.
   */
  model: ImageModelCapabilities | null;
}

export default function piImageGenExtension(pi: ExtensionAPI): void {
  let settings: ImageGenSettings = {};
  // Thoth: Pi's image registry can serve the default model.
  let registry: ImageModelRegistry | undefined;
  let sessionCwd = process.cwd();
  let discoveredCapabilities: Partial<ImageModelCapabilities> | undefined;
  let discoveryRevision = 0;

  // Thoth hook: publish tool definitions UI-only so viewers can render them,
  // refreshing on every (re-)registration and withdrawing on shutdown.
  const definitions = new Map<string, ToolDefinitionLike>();
  let publication: ToolDefinitionHandle | undefined;
  const routeLabel = (): string | undefined => {
    const model = trimmedSetting(settings.defaultModel);
    if (!model) return undefined;
    // Same `provider/model` ids as the result's details, so call, error and
    // success rows name the route identically.
    const resolved = resolveModel(model, settings, registry);
    if (!('error' in resolved)) {
      return `${routeProviderLabel(resolved.provider)}/${resolved.requestedId}`;
    }
    return [trimmedSetting(settings.defaultProvider), model].filter(Boolean).join('/');
  };
  const registerTool = (tool: Parameters<ExtensionAPI['registerTool']>[0]): void => {
    pi.registerTool(tool);
    definitions.set(tool.name, tool as unknown as ToolDefinitionLike);
    publication?.publish([tool as unknown as ToolDefinitionLike]);
  };

  // Single generate path shared by the tool's execute() and the /image-gen
  // generate command, so options construction and signal wiring can't drift
  // between the two. Callers layer their own result formatting / error surface
  // on top (a tool result vs. a UI notification).
  const runGenerate = (
    params: GenerateImageParams,
    cwd: string,
    signal?: AbortSignal,
    modelRegistry?: ImageModelRegistry,
    onProgress?: (phase: 'loading-inputs' | 'waiting-provider' | 'saving-output') => void,
  ): Promise<ImageGenResult> => {
    const effectiveModel = resolveImageToolCapabilities(settings, discoveredCapabilities, modelRegistry).model;
    const opts: Parameters<typeof generateImage>[1] = {
      cwd,
      settings,
      ...(effectiveModel ? { modelCapabilities: effectiveModel } : {}),
    };
    if (signal) opts.signal = signal;
    if (modelRegistry) opts.modelRegistry = modelRegistry;
    if (onProgress) opts.onProgress = onProgress;
    return generateImage(params, opts);
  };

  // Register (or re-register) the tool with a schema shaped for the currently
  // configured provider. `registerTool` is keyed by name, so a repeat call
  // overwrites the previous definition — we call this on session_start (once
  // settings are loaded) and again after `/image-gen reload`, so the parameter
  // set always reflects the active model. Notably, `quality` only appears for
  // providers whose API honors it; the model never sees a no-op knob it would
  // otherwise have to reason about.
  const registerImageTool = (): void => {
    const caps = resolveImageToolCapabilities(settings, discoveredCapabilities, registry);
    registerTool({
      name: 'image_generate',
      label: 'ImageGen',
      ...(createImageToolRenderers({ title: 'ImageGen', route: routeLabel, cwd: () => sessionCwd }) as object),
      description:
        'Generate or edit images. The primary route is configured in pi-image-gen.default (legacy defaultProvider/defaultModel also work), with optional ordered fallback routes for safely classified failures. This tool does not accept provider or model parameters. Pass `image` to do image-to-image / edit / style transfer / character preservation: a regular image file inside the session cwd (absolute or relative) or a public http(s) URL. To iterate on a previous result, pass its file path back when it is inside cwd. Do NOT pass base64 or data: URIs — write bytes to a file under cwd first. Saves the output to disk and returns the absolute path(s) with bounded inline image previews when available. Use saved originals, not preview copies, for edits or exact pixel inspection. When reporting the result to the user, copy the output lines from the tool result verbatim: raster and GIF lines are inline image Markdown, while SVG lines are ordinary file links and must stay links (never convert them into image embeds). Do not just paste the bare path. Run /image-gen list to see the active model.',
      promptSnippet:
        'Generate or edit images, including raster photos and graphics, native GIF animation, and editable SVG where the active model supports them. Prefer repo-native SVG/CSS/canvas when editability or exact integration with existing assets matters.',
      promptGuidelines: buildImageGuidelines(caps),
      parameters: buildImageToolParameters(caps) as never,
      async execute(_toolCallId: string, rawParams: unknown, signal, onUpdate, ctx) {
        const params = rawParams as GenerateImageParams;
        const cwd = ctx?.cwd ?? sessionCwd;
        try {
          const result = await runGenerate(
            params,
            cwd,
            signal,
            ctx.modelRegistry as unknown as ImageModelRegistry,
            (phase) => onUpdate?.({
              content: [{ type: 'text' as const, text: progressMessage(phase) }],
              details: { phase },
            }),
          );
          const previews = await buildImagePreviews(result.images, signal);
          return {
            content: [{ type: 'text' as const, text: formatToolResultText(result) }, ...previews],
            details: result,
          };
        } catch (error) {
          // Both surfaces are sanitized (see errors.ts): errorMessageForUser
          // returns an ImageGenError's vetted, body-free hint (and a generic
          // sentence for any unexpected throw), while toLogSummary gives stderr a
          // terse category. Neither echoes a raw fs/fetch error or response body.
          console.error(`[pi-image-gen] image_generate failed: ${toLogSummary(error)}`);
          throw new Error(`image_generate failed: ${errorMessageForUser(error)}`);
        }
      },
    });
  };

  const registerSpriteTool = (): void => {
    const caps = resolveImageToolCapabilities(settings, discoveredCapabilities, registry);
    registerTool({
      name: SPRITE_TOOL,
      label: 'SpriteGen',
      ...(createImageToolRenderers({ title: 'SpriteGen', route: routeLabel, cwd: () => sessionCwd }) as object),
      description:
        'Generate one coherent transparent sprite sheet, then locally split, align, validate, and encode it. Disabled unless pi-image-gen.spriteGeneration.enabled is true. Uses the same configured provider/model, safe reference-image rules, and generation boundary as image_generate. One call makes exactly one image-generation request and never retries automatically.',
      promptSnippet: 'Generate one coherent action as a PNG sprite-sheet bundle and optional APNG or animated WebP.',
      promptGuidelines: buildSpriteGuidelines(),
      parameters: buildSpriteToolParameters(caps) as never,
      async execute(_toolCallId: string, rawParams: unknown, signal, onUpdate, ctx) {
        const params = rawParams as SpriteGenerateParams;
        const cwd = ctx?.cwd ?? sessionCwd;
        try {
          const result = await runSpritePipeline(params, {
            cwd,
            settings,
            ...(caps.model ? { modelCapabilities: caps.model } : {}),
            ...(signal ? { signal } : {}),
            modelRegistry: ctx.modelRegistry as unknown as ImageModelRegistry,
            onProgress: (phase) => onUpdate?.({
              content: [{ type: 'text' as const, text: spriteProgressMessage(phase) }],
              details: { phase },
            }),
          });
          return {
            content: [{ type: 'text' as const, text: formatSpriteToolResult(result, markdownImageUrl) }],
            details: result,
          };
        } catch (error) {
          console.error(`[pi-image-gen] sprite_generate failed: ${toLogSummary(error)}`);
          throw new Error(`sprite_generate failed: ${errorMessageForUser(error)} No automatic retry was made.`);
        }
      },
    });
  };

  const syncToolActivation = (): void => {
    const generationEnabled = isImageGenerationEnabled(settings);
    const spriteEnabled = generationEnabled && normalizeSpriteSettings(settings.spriteGeneration).enabled;
    const active = pi.getActiveTools().filter((name) => !GENERATION_TOOLS.includes(name));
    if (generationEnabled) active.push('image_generate');
    if (spriteEnabled) active.push(SPRITE_TOOL);
    pi.setActiveTools([...new Set(active)]);
  };

  const publishSettings = async (nextSettings: ImageGenSettings): Promise<boolean> => {
    const revision = ++discoveryRevision;
    let nextDiscovered: Partial<ImageModelCapabilities> | undefined;
    // A disabled namespace never resolves routes or inspects credentials, even
    // for best-effort OpenRouter capability discovery.
    if (isImageGenerationEnabled(nextSettings)) {
      const model = trimmedSetting(nextSettings.defaultModel);
      if (model) {
        const resolved = resolveModel(model, nextSettings, registry);
        if (!('error' in resolved)) {
          // Thoth discovery hook: qualified pass-through picks keep generic capabilities.
          const genericPick = resolved.provider.builtIn && resolved.provider.id === 'openrouter' &&
            !resolved.capabilities && model.startsWith('openrouter/');
          nextDiscovered = await discoverOpenRouterCapabilities(
            resolved,
            !genericPick && nextSettings.modelDiscovery !== false && nextSettings.openRouterDiscovery !== false,
          );
        }
      }
    }
    if (revision !== discoveryRevision) return false;
    // Publish one coherent snapshot: execute-time settings, discovered controls,
    // and the advertised schema must always advance together.
    settings = nextSettings;
    discoveredCapabilities = nextDiscovered;
    registerImageTool();
    registerSpriteTool();
    syncToolActivation();
    return true;
  };

  // Register with renderers at load so components built before the async
  // settings work (history rebuilt on reload/resume) find a renderer. Session
  // start refreshes the schema and owns activation.
  registerImageTool();
  registerSpriteTool();

  pi.on('session_start', async (_event: unknown, ctx: ExtensionContext) => {
    sessionCwd = ctx.cwd;
    registry = ctx.modelRegistry as unknown as ImageModelRegistry;
    await publishSettings(loadImageGenSettings(ctx.cwd, isProjectTrusted(ctx)));
    if (ctx.hasUI && definitions.size) {
      publication ??= publishToolDefinitions([...definitions.values()]);
    }
  });

  pi.on('session_shutdown', () => {
    publication?.withdraw();
    publication = undefined;
  });

  pi.registerCommand('image-gen', {
    description:
      'pi-image-gen: /image-gen [list|doctor|setup|reload|migrate [--dry-run] [--scope all|global|agent|project]|set provider <id>|set model <id>|use <provider> <model>|generate <prompt>]',
    getArgumentCompletions: (prefix: string) => imageGenCompletions(prefix, settings),
    handler: async (args: string | undefined, ctx: ExtensionContext) => {
      const raw = (args ?? '').trim();
      const tokens = raw.split(/\s+/).filter(Boolean);
      if (tokens[0] === 'migrate') {
        let dryRun = false;
        let scope: MigrationScope = 'all';
        let scopeSeen = false;
        for (let index = 1; index < tokens.length; index++) {
          if (tokens[index] === '--dry-run' && !dryRun) dryRun = true;
          else if (tokens[index] === '--scope' && !scopeSeen && ['all', 'global', 'agent', 'project'].includes(tokens[index + 1] ?? '')) {
            scope = tokens[++index] as MigrationScope;
            scopeSeen = true;
          } else {
            ctx.ui.notify('Usage: /image-gen migrate [--dry-run] [--scope all|global|agent|project]. No files changed.', 'error');
            return;
          }
        }
        const reports = await migrateImageGenSettings({ cwd: ctx.cwd, projectTrusted: isProjectTrusted(ctx), scope, dryRun });
        ctx.ui.notify([
          dryRun ? 'Migration dry run — no files changed or backups created.' : 'Image config migration to version 2:',
          ...reports.map((report) => `${report.scope}: ${report.status} — ${report.path}\n${report.message}${report.backupPath ? `\nBackup: ${report.backupPath}` : ''}`),
        ].join('\n'), reports.some((report) => report.status === 'blocked' || report.status === 'error') ? 'warning' : 'info');
        if (!dryRun && reports.some((report) => report.status === 'migrated')) {
          try { await publishSettings(loadImageGenSettings(ctx.cwd, isProjectTrusted(ctx))); }
          catch (error) { ctx.ui.notify(`Migration results above are saved, but settings could not reload: ${errorMessageForUser(error)}`, 'warning'); }
        }
        return;
      }
      if (tokens[0] === 'doctor') {
        const report = await diagnoseImageGen(
          settings,
          ctx.cwd,
          ctx.modelRegistry as unknown as ImageModelRegistry,
        );
        const doctorStyle = createCommandStyle(themeFromContext(ctx));
        ctx.ui.notify(report.map((line, index) => doctorStyle.doctorLine(line, index)).join('\n'), report.some((line) => line.startsWith('ERROR')) ? 'error' : 'info');
        return;
      }
      if (tokens[0] === 'reload') {
        await publishSettings(loadImageGenSettings(ctx.cwd, isProjectTrusted(ctx)));
        const sprite = normalizeSpriteSettings(settings.spriteGeneration);
        ctx.ui.notify([
          `pi-image-gen settings reloaded. Image generation is ${isImageGenerationEnabled(settings) ? 'enabled' : 'disabled'}.`,
          `Sprite generation is ${sprite.enabled ? 'enabled' : 'disabled'}.`,
        ].join(' '), 'info');
        return;
      }
      // Listing and the bare command keep their read-only disabled report below;
      // every other action must fail before touching routes or credentials.
      if (!isImageGenerationEnabled(settings) && tokens.length > 0 && tokens[0] !== 'list') {
        ctx.ui.notify(
          'Image generation is disabled. Set pi-image-gen.enabled to true, then run /image-gen reload.',
          'error',
        );
        return;
      }
      if (tokens[0] === 'generate') {
        const prompt = raw.slice(tokens[0].length).trim();
        if (!prompt) {
          ctx.ui.notify(`Usage: /image-gen ${tokens[0]} <prompt>`, 'error');
          return;
        }
        const cwd = ctx.cwd ?? sessionCwd;
        const commandController = new AbortController();
        const forwardAbort = () => commandController.abort(ctx.signal?.reason);
        ctx.signal?.addEventListener('abort', forwardAbort, { once: true });
        const dialogController = new AbortController();
        const cancellationDialog =
          ctx.mode === 'tui'
            ? ctx.ui
                .select('Generating image… Esc cancels', ['Cancel generation'], {
                  signal: dialogController.signal,
                })
                .then(() => {
                  if (!dialogController.signal.aborted) commandController.abort();
                })
            : undefined;
        try {
          const result = await runGenerate(
            { prompt },
            cwd,
            commandController.signal,
            ctx.modelRegistry as unknown as ImageModelRegistry,
            (phase) => ctx.ui.setStatus('pi-image-gen', progressMessage(phase)),
          );
          ctx.ui.notify(formatCommandSummary(result), 'info');
        } catch (error) {
          console.error(`[pi-image-gen] /image-gen generate failed: ${toLogSummary(error)}`);
          ctx.ui.notify(`image generation failed: ${errorMessageForUser(error)}`, 'error');
        } finally {
          ctx.signal?.removeEventListener('abort', forwardAbort);
          dialogController.abort();
          await cancellationDialog;
          ctx.ui.setStatus('pi-image-gen', undefined);
        }
        return;
      }

      const saveDefaults = async (
        update: Pick<ImageGenSettings, 'defaultProvider' | 'defaultModel'>,
      ): Promise<boolean> => {
        try {
          const current = loadImageGenSettings(ctx.cwd, isProjectTrusted(ctx));
          const model = update.defaultModel ?? current.defaultModel;
          const provider = update.defaultProvider ?? current.defaultProvider;
          await updateProjectImageGenSettings(ctx.cwd, isProjectTrusted(ctx),
            model && provider ? { default: { model, provider } } : update);
          await publishSettings(loadImageGenSettings(ctx.cwd, isProjectTrusted(ctx)));
          return true;
        } catch (error) {
          const message =
            error instanceof SettingsWriteError
              ? error.message
              : 'Could not update project settings.';
          ctx.ui.notify(message, 'error');
          return false;
        }
      };

      if (tokens[0] === 'setup') {
        if (!ctx.hasUI) {
          ctx.ui.notify('Guided setup needs an interactive Pi host. Use /image-gen list, then /image-gen use <provider> <model>.', 'error');
          return;
        }
        const login = discoverLoginRoutes(ctx.modelRegistry as unknown as ImageModelRegistry, settings);
        const routes = listProviderRoutes(settings).filter(
          (route) => route.configuredBySettings ||
            supportsLiveModelDiscovery(route) || // Thoth: discovery routes remain available offline.
            (route.id === 'codex-subscription' && login.codex) ||
            (route.id === 'meta-subscription' && login.meta),
        );
        if (routes.length === 0) {
          ctx.ui.notify('No configured API-key or custom routes were found. Configure authentication, then run /image-gen setup again.', 'error');
          return;
        }
        const style = createCommandStyle(themeFromContext(ctx));
        const routeLabels = routes.map((route) => `${style.accent(route.id)} — ${route.label}`);
        const routeChoice = await ctx.ui.select('Choose an image provider', routeLabels);
        if (!routeChoice) return;
        const route = routes[routeLabels.indexOf(routeChoice)];
        if (!route) return;
        const routeId = route.id;
        if (route.id === 'mai-api' || route.id === 'azure-openai-api') {
          ctx.ui.notify(`Azure uses your deployment name, which may differ from the catalog model name. Use /image-gen use ${route.id} <deployment-name>.`, 'info');
          return;
        }
        // Thoth discovery hook: choose from the shared catalog/live row model.
        const { rows, diagnostic } = await loadProviderModelRows(route, settings);
        if (diagnostic) ctx.ui.notify(style.diagnostic(diagnostic), 'warning');
        if (rows.length === 0) {
          ctx.ui.notify(`Provider ${routeId} accepts pass-through model ids. Use /image-gen use ${routeId} <model>.`, 'info');
          return;
        }
        const labels = rows.map((row) => style.modelRow(row));
        const choice = await ctx.ui.select('Choose an image model', labels);
        const row = choice === undefined ? undefined : rows[labels.indexOf(choice)];
        if (!row) return;
        if (!(await saveDefaults({ defaultProvider: routeId, defaultModel: row.selectionId }))) return;
        ctx.ui.notify(`Using ${routeId} with ${row.id}.`, 'info');
        return;
      }

      if (tokens[0] === 'set' && tokens[1] === 'provider') {
        if (tokens.length !== 3) {
          ctx.ui.notify('Usage: /image-gen set provider <provider>', 'error');
          return;
        }
        const provider = canonicalProviderRouteId(tokens[2]!, settings);
        if (!provider) {
          const detail = tokens[2] === 'meta' ? ' Use meta-api or meta-subscription.' : '';
          ctx.ui.notify(`Unknown provider route "${tokens[2]}".${detail} Run /image-gen list.`, 'error');
          return;
        }
        if (!(await saveDefaults({ defaultProvider: provider }))) return;
        const current = trimmedSetting(settings.defaultModel);
        const pairing = current ? resolveModel(current, settings, registry) : undefined;
        const warning = pairing && 'error' in pairing ? ` ${pairing.error}` : '';
        ctx.ui.notify(`Default provider set to ${provider}.${warning}`, warning ? 'warning' : 'info');
        return;
      }

      if (tokens[0] === 'set' && tokens[1] === 'model') {
        if (tokens.length !== 3) {
          ctx.ui.notify('Usage: /image-gen set model <model>', 'error');
          return;
        }
        if (!trimmedSetting(settings.defaultProvider)) {
          ctx.ui.notify(
            'Set a provider first, or use /image-gen use <provider> <model> to select both.',
            'error',
          );
          return;
        }
        const model = tokens[2]!;
        const pairing = resolveModel(model, { ...settings, defaultModel: model }, registry);
        if ('error' in pairing) {
          ctx.ui.notify(pairing.error, 'error');
          return;
        }
        if (!(await saveDefaults({ defaultModel: model }))) return;
        ctx.ui.notify(`Default model set to ${model}.`, 'info');
        return;
      }

      if (tokens[0] === 'use') {
        if (tokens.length !== 3) {
          ctx.ui.notify('Usage: /image-gen use <provider> <model>', 'error');
          return;
        }
        const provider = canonicalProviderRouteId(tokens[1]!, settings);
        if (!provider) {
          const detail = tokens[1] === 'meta' ? ' Use meta-api or meta-subscription.' : '';
          ctx.ui.notify(`Unknown provider route "${tokens[1]}".${detail} Run /image-gen list.`, 'error');
          return;
        }
        const model = tokens[2]!;
        const pairing = resolveModel(model, {
          ...settings,
          defaultProvider: provider,
          defaultModel: model,
        });
        if ('error' in pairing) {
          ctx.ui.notify(pairing.error, 'error');
          return;
        }
        if (!(await saveDefaults({ defaultProvider: provider, defaultModel: model }))) return;
        ctx.ui.notify(`Using ${provider} with ${model}.`, 'info');
        return;
      }

      if (tokens.length > 0 && tokens[0] !== 'list') {
        ctx.ui.notify(
          'Usage: /image-gen [list|doctor|setup|reload|migrate [--dry-run] [--scope all|global|agent|project]|set provider <id>|set model <id>|use <provider> <model>|generate <prompt>]',
          'error',
        );
        return;
      }

      if (!isImageGenerationEnabled(settings)) {
        ctx.ui.notify([
          'Image generation: disabled (pi-image-gen.enabled=false).',
          `Config schema: ${settings.version ?? 'legacy/unversioned'} (current: ${IMAGE_CONFIG_VERSION})`,
          'Set pi-image-gen.enabled to true, then run /image-gen reload.',
        ].join('\n'), 'info');
        return;
      }

      const listRegistry = ctx.modelRegistry as unknown as ImageModelRegistry;
      const listSettings = settings;
      const loginStatus = discoverLoginRoutes(listRegistry, listSettings);
      // Thoth discovery hook: merge live rows in parallel so one timeout bounds list latency.
      const routes = await Promise.all(listProviderRoutes(listSettings).map(async (route) => ({
        ...route,
        configured:
          route.configuredBySettings ||
          (route.id === 'codex-subscription' && loginStatus.codex) ||
          (route.id === 'meta-subscription' && loginStatus.meta),
        ...await loadProviderModelRows(route, listSettings),
      })));
      const configured = routes.filter((route) => route.configured);
      const defaultModel = trimmedSetting(listSettings.defaultModel);
      const resolvedDefault = defaultModel ? resolveModel(defaultModel, listSettings, listRegistry) : undefined;
      const defaultProvider = describeDefaultProvider(listSettings, resolvedDefault, loginStatus.meta);
      const defaultProblem = resolvedDefault && 'error' in resolvedDefault ? resolvedDefault.error : undefined;
      const sprite = normalizeSpriteSettings(listSettings.spriteGeneration);
      const style = createCommandStyle(themeFromContext(ctx));
      const lines = [
        style.ok('Image generation: enabled'),
        `Output directory: ${typeof listSettings.outputDir === 'string' && listSettings.outputDir.trim() ? listSettings.outputDir : DEFAULT_IMAGE_OUTPUT_DIR}`,
        `Sprite generation: ${sprite.enabled ? `enabled (${sprite.defaultRows}x${sprite.defaultColumns}, ${sprite.defaultFormat.toUpperCase()}, ${sprite.frameDurationMs} ms, ${sprite.strictValidation ? 'strict QC' : 'advisory QC'})` : 'disabled'}`,
        ...(sprite.enabled ? [`Sprite output directory: ${sprite.outputDir}`] : []),
        `Config schema: ${listSettings.version ?? 'legacy/unversioned'} (current: ${IMAGE_CONFIG_VERSION})`,
        `Default provider: ${defaultProvider}`,
        `Default model: ${defaultModel ?? '(not set)'}`,
        fallbackRouteSummary(listSettings),
        ...(defaultProblem ? [style.error(`  ! ${defaultProblem}`)] : []),
        '',
        style.heading('Configured providers:'),
        ...(configured.length > 0
          ? configured.map(
              (route) =>
                `  - ${route.label} (${route.id}; ${route.authentication === 'subscription' ? 'Pi login' : route.authentication})`,
            )
          : [
              '  (none — set OPENAI_API_KEY / GEMINI_API_KEY / DASHSCOPE_API_KEY / OPENROUTER_API_KEY / ARK_API_KEY / META_API_KEY, or use /login for Meta/Codex)',
            ]),
        '',
        style.heading('Available providers and models:'),
        ...routes.flatMap((route) => [
          `  ${route.label} (${route.id}) [${route.configured ? style.ok('configured') : style.dim('not configured')}]`,
          ...(route.diagnostic ? [`    ${style.diagnostic(route.diagnostic)}`] : []),
          ...(route.rows.length > 0
            ? route.rows.map((row) => `    - ${style.modelRow(row)}${row.lifecycle ? ` ${style.lifecycle(row.lifecycle)}` : ''}`)
            : route.acceptsAnyModel
              ? ['    - <model-id> (pass-through; provider catalog is not fixed)']
              : ['    - (no models declared)']),
        ]),
      ];
      ctx.ui.notify(lines.join('\n'), 'info');
    },
  });
}

export function imageGenCompletions(prefix: string, settings: ImageGenSettings): Array<{ value: string; label: string }> | null {
  try { settings = normalizeImageGenSettings(settings); } catch { return null; }
  const generationEnabled = isImageGenerationEnabled(settings);
  const commands = generationEnabled
    ? ['list', 'doctor', 'setup', 'reload', 'generate', 'migrate', 'migrate --dry-run', 'migrate --scope all', 'migrate --scope global', 'migrate --scope agent', 'migrate --scope project', 'set provider', 'set model', 'use']
    : ['list', 'reload', 'migrate', 'migrate --dry-run', 'migrate --scope all', 'migrate --scope global', 'migrate --scope agent', 'migrate --scope project'];
  const raw = prefix.trimStart();
  if (!generationEnabled) {
    const safe = [...new Set(commands)].filter((value) => value.startsWith(raw)).slice(0, 50)
      .map((value) => ({ value, label: value }));
    return safe.length > 0 ? safe : null;
  }
  const routes = listProviderRoutes(settings);
  const candidates = [...commands];
  for (const route of routes) {
    candidates.push(`set provider ${route.id}`);
    candidates.push(`use ${route.id}`);
    for (const model of route.modelIds) candidates.push(`use ${route.id} ${model}`);
  }
  const selected = trimmedSetting(settings.defaultProvider);
  const selectedRouteId = selected ? (canonicalProviderRouteId(selected, settings) ?? selected) : undefined;
  const selectedRoute = routes.find((route) => route.id === selectedRouteId);
  for (const model of selectedRoute?.modelIds ?? []) candidates.push(`set model ${model}`);
  const unique = [...new Set(candidates)]
    .filter((value) => value.startsWith(raw))
    .slice(0, 50)
    .map((value) => ({ value, label: value }));
  return unique.length > 0 ? unique : null;
}

export async function diagnoseImageGen(
  settings: ImageGenSettings,
  cwd: string,
  registry?: ImageModelRegistry,
): Promise<string[]> {
  const lines = ['pi-image-gen doctor'];
  try { settings = normalizeImageGenSettings(settings); }
  catch (error) { return [...lines, `ERROR: ${errorMessageForUser(error)}`]; }
  if (!isImageGenerationEnabled(settings)) {
    return [...lines, 'Image generation is disabled (pi-image-gen.enabled=false). No provider routes were inspected.'];
  }
  lines.push(`OK: config schema ${settings.version ?? 'legacy/unversioned'} is supported (current: ${IMAGE_CONFIG_VERSION}).`);
  try { lines.push(`OK: ${configuredImageRoutes(settings).length} configured fallback route(s) are valid.`); }
  catch (error) { lines.push(`ERROR: ${errorMessageForUser(error)}`); }
  const model = trimmedSetting(settings.defaultModel);
  const provider = trimmedSetting(settings.defaultProvider);
  if (!model) lines.push('ERROR: defaultModel is not set.');
  const resolvedModel = model ? resolveModel(model, settings, registry) : undefined;
  const fromPi = resolvedModel !== undefined && !('error' in resolvedModel) && resolvedModel.provider.api === 'pi';
  if (!provider && !fromPi) lines.push('WARN: defaultProvider is not set; legacy automatic routing is active.');
  if (resolvedModel) {
    const resolved = resolvedModel;
    if ('error' in resolved) lines.push(`ERROR: ${resolved.error}`);
    else {
      const login = registry ? discoverLoginRoutes(registry, settings) : { codex: false, meta: false };
      const loginReady = resolved.provider.builtIn && (
        (resolved.provider.id === 'codex' && login.codex) ||
        (resolved.provider.id === 'meta' && login.meta && canUseMetaOAuth(resolved.provider))
      );
      const authReady = fromPi || (resolved.provider.builtIn && resolved.provider.id === 'codex'
        ? login.codex
        : resolved.provider.authMode === 'oauth'
          ? loginReady
          : resolved.provider.authMode === 'api-key'
            ? Boolean(resolved.provider.apiKey)
            : loginReady || resolved.provider.customAuth?.type === 'none' || Boolean(resolved.provider.apiKey));
      lines.push(`OK: ${resolved.provider.id}/${resolved.requestedId} resolves${fromPi ? ' through the Pi image registry' : ''}.`);
      lines.push(authReady ? 'OK: authentication is configured or resolved at request time.' : 'ERROR: authentication is not configured for the selected route.');
    }
  }
  if (settings.requestTimeoutMs !== undefined &&
      (!Number.isInteger(settings.requestTimeoutMs) || settings.requestTimeoutMs < 1_000 || settings.requestTimeoutMs > 900_000)) {
    lines.push('ERROR: requestTimeoutMs must be an integer from 1000 to 900000.');
  } else {
    lines.push(`OK: request timeout is ${settings.requestTimeoutMs ?? 120_000}ms.`);
  }
  const rawCustom = settings.customProviders as unknown;
  if (rawCustom !== undefined && (typeof rawCustom !== 'object' || rawCustom === null || Array.isArray(rawCustom))) {
    lines.push('ERROR: customProviders must be an object.');
  } else if (rawCustom && typeof rawCustom === 'object') {
    for (const [id, raw] of Object.entries(rawCustom as Record<string, unknown>)) {
      if (isReservedProviderRouteId(id)) {
        lines.push(`ERROR: custom provider ${id} uses a reserved route id.`);
        continue;
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        lines.push(`ERROR: customProviders.${id} must be an object.`);
        continue;
      }
      const route = listProviderRoutes({ ...settings, customProviders: { [id]: raw as never } })
        .find((candidate) => candidate.id === id);
      lines.push(route ? `OK: custom provider ${id} is valid.` : `ERROR: custom provider ${id} is malformed or uses a reserved id.`);
    }
  }
  const configured = typeof settings.outputDir === 'string' && settings.outputDir.trim() ? settings.outputDir : DEFAULT_IMAGE_OUTPUT_DIR;
  const output = isAbsolute(configured) ? configured : resolve(cwd, configured);
  let probe = output;
  while (true) {
    let info;
    try {
      info = await stat(probe);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        lines.push('ERROR: the configured output path cannot be inspected.');
        break;
      }
      try {
        const linkInfo = await lstat(probe);
        if (linkInfo.isSymbolicLink()) {
          lines.push('ERROR: the configured output path contains a dangling symbolic link.');
          break;
        }
      } catch (linkError) {
        if ((linkError as NodeJS.ErrnoException).code !== 'ENOENT') {
          lines.push('ERROR: the configured output path cannot be inspected.');
          break;
        }
      }
      const parent = dirname(probe);
      if (parent === probe) {
        lines.push('ERROR: no existing parent was found for the configured output directory.');
        break;
      }
      probe = parent;
      continue;
    }
    if (!info.isDirectory()) {
      lines.push('ERROR: the configured output path contains an existing non-directory component.');
      break;
    }
    try {
      await access(probe, fsConstants.W_OK | fsConstants.X_OK);
      lines.push('OK: output directory or its nearest existing parent is writable.');
    } catch {
      lines.push('ERROR: the configured output directory or its nearest existing parent is not writable.');
    }
    break;
  }
  if (!lines.some((line) => line.startsWith('ERROR'))) lines.push('PASS: no blocking configuration problems found.');
  return lines;
}

function progressMessage(phase: 'loading-inputs' | 'waiting-provider' | 'saving-output'): string {
  if (phase === 'loading-inputs') return 'Loading and validating image inputs…';
  if (phase === 'waiting-provider') return 'Waiting for the image provider…';
  return 'Saving generated image output…';
}

function trimmedSetting(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim() || undefined;
}

function discoverLoginRoutes(
  registry: ImageModelRegistry,
  settings: ImageGenSettings,
): { codex: boolean; meta: boolean } {
  try {
    const available = registry.getAvailable();
    const isOAuth = (model: (typeof available)[number]): boolean => {
      if (!registry.isUsingOAuth) return false;
      try {
        return registry.isUsingOAuth(model);
      } catch {
        return false;
      }
    };
    const codex = available.some(
      (model) => model.provider === 'openai-codex' && isOAuth(model),
    );
    const metaRoute = resolveModel('muse-image-1.0', {
      ...settings,
      defaultProvider: 'meta-subscription',
    });
    const officialMetaRoute = !('error' in metaRoute) && canUseMetaOAuth(metaRoute.provider);
    const meta =
      officialMetaRoute &&
      available.some((model) => model.provider === 'meta' && isOAuth(model));
    return { codex, meta };
  } catch {
    return { codex: false, meta: false };
  }
}

function describeDefaultProvider(
  settings: ImageGenSettings,
  resolved: ReturnType<typeof resolveModel> | undefined,
  hasMetaLogin: boolean,
): string {
  const selected = trimmedSetting(settings.defaultProvider);
  if (settings.defaultProvider !== undefined && !selected) return '(invalid: blank)';
  if (resolved && !('error' in resolved) && resolved.provider.api === 'pi') return `${resolved.provider.id} (Pi image registry)`;
  if (selected) return canonicalProviderRouteId(selected, settings) ?? `${selected} (invalid)`;
  if (!resolved || 'error' in resolved) return '(not set)';
  const provider = resolved.provider;
  if (!provider.builtIn) return `${provider.id} (inferred)`;
  if (provider.id === 'codex') return 'codex-subscription (inferred)';
  if (provider.id === 'meta') {
    return `${hasMetaLogin ? 'meta-subscription' : 'meta-api'} (inferred)`;
  }
  return `${provider.id}-api (inferred)`;
}

/**
 * The verified quality vocabulary is specific to OpenAI's **gpt-image**
 * family. Other OpenAI-wire models served under the same API use a different
 * vocabulary — DALL·E 3, for instance, takes `standard`/`hd` — so matching the
 * wire format (or even the built-in `openai` provider) is not enough; we must
 * see a gpt-image model id.
 *
 * This holds for two routes to gpt-image:
 *   - the built-in OpenAI provider (remote ids in the `gpt-image-*` family), and
 *   - OpenRouter, whose remote id embeds the underlying model (`openai/gpt-image-2`).
 *
 * It deliberately excludes `openai/dall-e-3` (built-in openai, but non-gpt-image)
 * and OpenRouter routes to non-OpenAI models (`bytedance-seed/seedream-4.5`, …).
 */
function honorsGptImageQuality(api: ApiStyle, remoteId: string): boolean {
  if (api !== 'openai' && api !== 'openrouter' && api !== 'codex') return false;
  return /(?:^|\/)gpt-image/i.test(remoteId);
}

/**
 * Derive the provider-dependent schema shape from settings.
 *
 * `quality` is exposed (as a constrained enum) ONLY when the resolved model is a
 * built-in-routed OpenAI gpt-image model — via the built-in `openai`, Codex, or
 * OpenRouter provider (see {@link honorsGptImageQuality}). For everything else — Gemini,
 * DashScope/Qwen, Ark/Seedream (no such knob), non-gpt-image OpenAI models like
 * DALL·E 3 (different vocabulary), and any custom provider (unknown vocabulary) —
 * `quality` is omitted so the model never sees a knob whose legal values we can't
 * guarantee. When the default model is unset or fails to resolve, we fall back to
 * the fully-featured schema so the tool stays usable and `execute` can surface a
 * friendly config error.
 */
export function resolveImageToolCapabilities(
  settings: ImageGenSettings,
  discovered?: Partial<ImageModelCapabilities>,
  registry?: ImageModelRegistry,
): ImageToolCapabilities {
  try { settings = normalizeImageGenSettings(settings); }
  catch { return { api: null, quality: QUALITY_VALUES, model: null }; }
  const defaultModel = trimmedSetting(settings.defaultModel);
  if (!defaultModel) return { api: null, quality: QUALITY_VALUES, model: null };
  const resolved = resolveModel(defaultModel, settings, registry);
  if ('error' in resolved) return { api: null, quality: QUALITY_VALUES, model: null };
  const { provider } = resolved;
  const quality =
    provider.builtIn && (provider.id === 'azure-openai' || honorsGptImageQuality(provider.api, resolved.remoteId))
      ? (resolved.capabilities?.qualityValues ?? QUALITY_VALUES)
      : !provider.builtIn &&
          resolved.customQualityValues &&
          (provider.api === 'openai' || provider.api === 'openrouter')
        ? (resolved.capabilities?.qualityValues ?? null)
        : null;
  const model = resolved.capabilities
    ? provider.builtIn || resolved.capabilitiesIncludeRegistry
      ? { ...(discovered ?? {}), ...resolved.capabilities }
      : {
          ...genericAdvertisedCapabilities(provider.api),
          ...(discovered ?? {}),
          ...(resolved.declaredCapabilities ?? {}),
        }
    : provider.api === 'mai'
      ? genericCapabilitiesForApi('mai')
      : provider.api === 'cloudflare'
        ? genericCapabilitiesForApi('cloudflare')
        : provider.api === 'openrouter' || provider.api === 'together'
        // Both routes accept arbitrary model ids, so their contract is the
        // wire shape's generic one plus anything discovery learned.
        ? { ...genericCapabilitiesForApi(provider.api), ...(discovered ?? {}) }
        : discovered
          ? { ...genericCapabilitiesForApi('openrouter'), ...discovered }
          : null;
  return {
    api: provider.api,
    quality,
    model: model ? capabilitiesForApi(model, provider.api) : null,
  };
}

/**
 * Fallback description for the `size` parameter when the active model has no
 * capability contract (custom providers without a registry match). Models
 * with a contract get a precise description from {@link capabilitySizeDescription}.
 */
function genericAdvertisedCapabilities(api: ApiStyle): ImageModelCapabilities {
  const capabilities = genericCapabilitiesForApi(api);
  if (api === 'gemini') {
    // `aspectRatios: ['auto']` is an internal validation fallback, not a model
    // declaration. Unknown partial Gemini contracts must keep both sizing
    // controls free-form unless the user explicitly narrows either field.
    delete capabilities.aspectRatios;
  }
  return capabilities;
}

export function sizeDescription(api: ApiStyle | null): string {
  if (api === 'ark') {
    return 'Image size such as "2048x2048". Seedream 5.0 / 5.0-lite / 4.5 require 2K or larger — "1024x1024" fails with InvalidParameter; only Seedream 4.0 accepts 1K sizes.';
  }
  if (api === 'mai') {
    return 'Text-to-image size as "<width>x<height>" (e.g. "1024x1024"). Each dimension must be at least 768. MAI 2.5 allows up to 1,048,576 total pixels and MAI 2.6 up to 2,359,296; MAI 2.7 has no published local ceiling. Azure deployment names do not identify the model version; the provider validates its limits.';
  }
  if (api === 'meta') {
    return 'Image size passed to Meta\'s image_generation tool. Official cookbook examples include "1024x1024", "1536x1024", and "1024x1536"; the provider validates the complete supported set.';
  }
  if (api === 'kling') {
    return 'Kling sizes output with aspectRatio plus an imageSize resolution tier (2k/4k/8k) and has no pixel-size field. Omit both to use the documented defaults (auto, 2k).';
  }
  if (api === 'krea') {
    return 'Krea sizes output with aspectRatio plus an imageSize resolution tier (1K/2K/4K) and has no pixel-size field. Omit both for automatic framing at the model default.';
  }
  if (api === 'pi') {
    return 'Output resolution such as "1K", "2K" or "4K", sent to the Pi image model unchanged; supported values depend on the model. Omit for its default.';
  }
  if (api === 'together') {
    return 'Image size as "<width>x<height>" (e.g. "1024x1024"), sent as Together\'s documented height/width fields. Omit to use the model default; each model validates its own range.';
  }
  return 'Image size hint such as "1024x1024". Provider-specific; ignored if unsupported.';
}

/** Capability-independent part of the `image` parameter description. */
const IMAGE_PARAM_BASE =
  'Optional reference image(s) for image-to-image / edit / style transfer / character preservation. Each entry MUST be either (a) a regular image file inside the session cwd — absolute or relative — or (b) a public http(s) URL. Symlinks, Base64 strings, and data: URIs are rejected; write raw image bytes to a file under cwd first. For a single image pass ["path"]. Multi-image conditioning is supported by OpenAI GPT Image models, Gemini, Qwen sync models, Meta Muse Image, and supported Microsoft MAI deployments. To iterate on a previous output inside cwd, pass that file path here.';

/** Pi declares exactly whether a registry model accepts reference images. */
function isTextOnly(caps: ImageToolCapabilities): boolean {
  return caps.api === 'pi' && caps.model?.maxReferenceImages === 0;
}

/**
 * Build the `image_generate` parameter schema for the resolved capabilities.
 * The invariant params are always present; everything else is shaped by the
 * active model's contract so the LLM sees exactly the knobs the provider
 * honors, with the documented values as ADVICE in enums and descriptions:
 * - `size` carries the model's documented form and limits in its description
 *   (never a schema pattern — the provider validates; private deployments may
 *   diverge from the cloud docs) and is hidden for Gemini-style models;
 * - `aspectRatio` / `imageSize` appear only for models that honor them
 *   (imageSize only when more than one tier exists);
 * - `n` carries the documented ceiling in its description (no `maximum`) and
 *   is hidden for models with no count knob;
 * - `image` spells out the model's documented reference-image contract;
 * - `quality` appears only when {@link resolveImageToolCapabilities} says the
 *   active provider honors it.
 */
export function buildImageToolParameters(caps: ImageToolCapabilities): TObject {
  const model = caps.model;
  const transparentFormat = model && fixedTransparentOutputFormat(model);
  const aspectRatios = model && hasAspectRatioKnob(model) ? model.aspectRatios : undefined;
  const declaredImageSizes = model?.imageSizes;
  const tieredImageSizes = (declaredImageSizes?.length ?? 0) > 1 ? declaredImageSizes : undefined;
  const genericGemini = caps.api === 'gemini' && !aspectRatios;
  const genericImageSize = genericGemini && !declaredImageSizes;
  const showSize = caps.api !== 'cloudflare' && !aspectRatios && !genericGemini;
  const sizeText = showSize
    ? caps.api === 'mai'
      ? `${(model ? capabilitySizeDescription(model, '1024x1024') : null) ?? sizeDescription(caps.api)} Each dimension must be at least 768 pixels; size is text-to-image only and must be omitted with reference images.`
      : ((model ? capabilitySizeDescription(model) : null) ?? sizeDescription(caps.api))
    : null;
  return Type.Object({
    prompt: Type.String({
      description: 'Text prompt describing what to generate or how to edit.',
    }),
    ...(isTextOnly(caps)
      ? {}
      : {
          image: Type.Optional(
            Type.Array(Type.String(), {
              maxItems: MAX_REFERENCE_IMAGE_INPUTS,
              description: model
                ? `${IMAGE_PARAM_BASE} ${referenceImageDescription(model)}`
                : IMAGE_PARAM_BASE,
            }),
          ),
        }),
    ...(caps.api !== 'meta' && caps.api !== 'ark' && caps.api !== 'mai' && (!model || model.nMax > 1)
      ? {
          n: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: MAX_GENERATED_IMAGES,
              // Model/provider ceilings remain advisory in the description,
              // while the extension-wide safety ceiling is enforced above.
              // A private deployment may still differ below that global ceiling.
              description: model
                ? `Number of images. Default 1 (integer; ${model.nMaxSource === 'extension' ? 'this extension supports' : 'the active model documents'} up to ${model.nMax}).`
                : `Number of images. Default 1 (integer; this extension supports up to ${MAX_GENERATED_IMAGES}).`,
            }),
          ),
        }
      : {}),
    ...(showSize && sizeText
      ? {
          size: Type.Optional(
            model?.sizes
              ? StringEnum(model.sizes, { description: sizeText })
              : Type.String({ description: sizeText }),
          ),
        }
      : {}),
    ...(model?.freeformAspectRatio
      ? { aspectRatio: Type.Optional(Type.String({ description: 'Aspect ratio such as "1:1" or "16:9", sent to the Pi image model unchanged.' })) }
      : {}),
    ...(aspectRatios || genericGemini
      ? {
          aspectRatio: Type.Optional(
            aspectRatios
              ? StringEnum(aspectRatios, {
                  description: 'Aspect ratio for the active model (it has no pixel-size knob).',
                })
              : Type.String({ description: 'Provider-supported aspect ratio such as "1:1" or "16:9".' }),
          ),
          ...(tieredImageSizes || genericImageSize
            ? {
                imageSize: Type.Optional(
                  tieredImageSizes
                    ? StringEnum(tieredImageSizes, {
                        description:
                          'Output resolution tier for the active model, in the provider\'s documented spelling. Omit for the default tier.',
                      })
                    : Type.String({ description: 'Provider-supported output resolution tier such as "1K" or "2K".' }),
                ),
              }
            : {}),
        }
      : {}),
    ...(caps.quality
      ? {
          quality: Type.Optional(
            StringEnum(caps.quality, {
              description: caps.quality.includes('low')
                ? `Quality level honored by the active provider. Allowed values: ${caps.quality.join(', ')}. Use "low" for fast drafts/thumbnails and a higher quality for final assets or dense text.`
                : `Quality level honored by the active provider. Allowed values: ${caps.quality.join(', ')}. Choose the value that matches the requested output.`,
            }),
          ),
        }
      : {}),
    ...(model?.outputFormats?.length
      ? { outputFormat: Type.Optional(StringEnum(model.outputFormats, { description: 'Output image encoding. GIF is generation-only; SVG editing and batch support are model-specific.' })) }
      : {}),
    ...(model?.backgroundValues?.length
      ? { background: Type.Optional(StringEnum(model.backgroundValues, {
          description: transparentFormat
            ? `Background behavior. Transparent output is automatically ${transparentFormat.toUpperCase()}; omit outputFormat.`
            : 'Background behavior. Transparent output requires a format that preserves alpha.',
        })) }
      : {}),
    ...(model?.responseFormats?.length
      ? {
          responseFormat: Type.Optional(StringEnum(model.responseFormats, {
            description: 'b64_json returns inline image bytes; url returns a signed OpenRouter download link that expires and is reported as metadata.expiresAt.',
          })),
        }
      : {}),
    ...(model?.supportsOutputCompression
      ? { outputCompression: Type.Optional(Type.Integer({ minimum: 0, maximum: 100, description: 'JPEG/WebP compression level from 0 to 100. GIF and SVG output do not accept compression.' })) }
      : {}),
    ...(model?.complexityValues?.length
      ? {
          complexity: Type.Optional(StringEnum(model.complexityValues, {
            description: `Planning effort, independent of quality. Allowed values: ${model.complexityValues.join(', ')}. For SVG output it controls the reference image, not the SVG author.`,
          })),
        }
      : {}),
    ...(model?.outputFormats?.includes('gif')
      ? {
          frameCount: Type.Optional(Type.Integer({
            minimum: MIN_GIF_FRAMES,
            maximum: MAX_GIF_FRAMES,
            description: `GIF frame count (${MIN_GIF_FRAMES}-${MAX_GIF_FRAMES}; default 9). Requires outputFormat gif and a generation request.`,
          })),
          frameDurationMs: Type.Optional(Type.Integer({
            minimum: MIN_GIF_FRAME_DURATION_MS,
            description: 'Per-frame GIF delay in milliseconds (default 200). The API rounds to the nearest 10 ms and caps the encoded delay. Requires outputFormat gif.',
          })),
        }
      : {}),
    ...(model?.supportsSvgAuthor
      ? {
          svgModel: Type.Optional(Type.String({
            description: 'Model that authors the SVG. Supply it when the account enables SVG model selection; omit it (and the effort) otherwise. The top-level model still renders the reference image.',
          })),
          svgReasoningEffort: Type.Optional(StringEnum(SVG_REASONING_EFFORTS, {
            description: 'SVG author reasoning effort, independent of image complexity. Requires svgModel and outputFormat svg.',
          })),
        }
      : {}),
    ...(model?.supportsMarkup
      ? { markup: Type.Optional(Type.String({ description: 'Transparent annotation PNG over the first input image for markup-guided edits. Requires an edit target and cannot be combined with mask.' })) }
      : {}),
    ...(model?.supportsMask
      ? { mask: Type.Optional(Type.String({ description: caps.api === 'ideogram'
        ? 'Mask path or URL for Ideogram precise edit. Black marks the area to edit and white the area to keep; requires one image target and keeps that image size.'
        : 'Mask image path or public URL for precise editing. Requires at least one image edit target; transparent mask regions are replaced.' })) }
      : {}),
    ...(model?.supportsNegativePrompt
      ? { negativePrompt: Type.Optional(Type.String({ description: 'Provider-native description of content to avoid.' })) }
      : {}),
    ...(model?.supportsSeed
      ? { seed: Type.Optional(Type.Integer({ minimum: 0, maximum: 2_147_483_647, description: 'Provider seed for more reproducible results; exact identity is not guaranteed.' })) }
      : {}),
    ...(model?.supportsPromptEnhance
      ? { promptEnhance: Type.Optional(Type.Boolean({ description: 'Allow provider-native prompt enhancement.' })) }
      : {}),
    ...(model?.supportsEnableThinking
      ? { enableThinking: Type.Optional(Type.Boolean({ description: 'Enable provider-side image reasoning; may increase latency.' })) }
      : {}),
    ...(model?.thinkingModeValues?.length
      ? {
          thinkingMode: Type.Optional(StringEnum(model.thinkingModeValues, {
            description: `Provider planning effort for the model that interprets the request before generating. Allowed values: ${model.thinkingModeValues.join(', ')}. Omit for the provider default.`,
          })),
        }
      : {}),
    ...(model?.thinkingLevels?.length
      ? {
          thinkingLevel: Type.Optional(StringEnum(model.thinkingLevels, {
            description: `Gemini generateContent maximum reasoning depth. Allowed values: ${model.thinkingLevels.join(', ')}.`,
          })),
        }
      : {}),
    ...(model?.supportsThoughtOutput
      ? { includeThoughts: Type.Optional(Type.Boolean({ description: 'Return Gemini thought parts in addition to the final image. Thought images and text are skipped by the saver.' })) }
      : {}),
    ...(model?.supportsSearchGrounding
      ? { searchGrounding: Type.Optional(Type.Boolean({ description: 'Ground the generated image in real-time Google Search results.' })) }
      : {}),
    ...(model?.supportsImageSearchGrounding
      ? { imageSearchGrounding: Type.Optional(Type.Boolean({ description: 'Enable Google Image Search within Google Search grounding. Supplying this alone also enables the search tool.' })) }
      : {}),
    ...(model?.supportsAsyncMode
      ? { asyncMode: Type.Optional(Type.Boolean({ description: 'Submit through the provider async task endpoint and poll for completion.' })) }
      : {}),
    ...(model?.supportsSequentialSets
      ? {
          sequentialMaxImages: Type.Optional(Type.Integer({
            minimum: model.sequentialMaxImages?.min ?? 1,
            maximum: model.sequentialMaxImages?.max ?? MAX_GENERATED_IMAGES,
            description: 'Maximum related images in a Wan image set; distinct from independent n variants.',
          })),
        }
      : {}),
    ...(model?.resolutionLevels?.length
      ? { resolutionLevel: Type.Optional(StringEnum(model.resolutionLevels, { description: 'Firefly output resolution level.' })) }
      : {}),
    ...(model?.promptReasonerValues?.length
      ? { promptReasoner: Type.Optional(StringEnum(model.promptReasonerValues, { description: 'Firefly prompt reasoning strategy; quality also returns generated alt text.' })) }
      : {}),
    ...(model?.supportsStrength
      ? { strength: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: 'Image-to-image influence; 0 keeps the input image, 1 ignores it.' })) }
      : {}),
    ...(model?.operations?.length
      ? { operation: Type.Optional(StringEnum(model.operations, { description: 'Dedicated Recraft operation. Omit to infer generate, image-to-image, or inpaint from the supplied inputs.' })) }
      : {}),
    ...(model?.supportsStyleReferences
      ? {
          styleId: Type.Optional(Type.String({ description: 'Reuse a Recraft style created from reference images.' })),
          styleReferenceUrls: Type.Optional(Type.Array(Type.String(), { description: 'Recraft style reference URLs or data URLs.' })),
        }
      : {}),
    ...(model?.styleMatchValues?.length
      ? { styleMatch: Type.Optional(StringEnum(model.styleMatchValues, { description: 'Recraft style matching mode.' })) }
      : {}),
    ...(model?.supportsTextLayout
      ? { textLayout: Type.Optional(Type.Array(Type.Any(), { description: 'Recraft V3 text layout: objects with text and a four-point bbox using 0–1 coordinates.' })) }
      : {}),
    ...(model?.supportsColorControls
      ? {
          colorControls: Type.Optional(Type.Array(Type.Any(), { description: 'Recraft color controls: objects with rgb [r,g,b] and optional weight.' })),
          backgroundColor: Type.Optional(Type.Any({ description: 'Recraft background color object with rgb [r,g,b] and optional weight.' })),
        }
      : {}),
    ...(model?.supportsWatermark
      ? { watermark: Type.Optional(Type.Boolean({ description: 'Add the provider AI watermark. Default false.' })) }
      : {}),
    ...(model?.supportsSeries
      ? { seriesMaxImages: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_GENERATED_IMAGES, description: 'Maximum related images in a coordinated series; this is not the same as independent n variants. Do not combine it with n on models that ignore n in series mode.' })) }
      : {}),
    ...(model?.supportsLayerDecomposition
      ? {
          layerDecomposition: Type.Optional(Type.Boolean({
            description: 'Seedream 5.x layer decomposition. Requires exactly one input image; outputs include a base image and editable PNG layers.',
          })),
          ...(model.layerMaxImages
            ? {
                layerMaxImages: Type.Optional(Type.Integer({
                  minimum: model.layerMaxImages.min,
                  maximum: model.layerMaxImages.max,
                  description: `Maximum total layer outputs including the base image (${model.layerMaxImages.min}-${model.layerMaxImages.max}). Requires layerDecomposition.`,
                })),
              }
            : {}),
          ...(model.supportsLayerTextRecognition
            ? {
                layerTextRecognition: Type.Optional(Type.Boolean({
                  description: 'Return rich OCR for regular text layers. Requires layerDecomposition.',
                })),
              }
            : {}),
        }
      : {}),
    resize: Type.Optional(imageResizeSchema()),
    filename: Type.Optional(Type.String({ description: 'Filename prefix (without extension).' })),
    outputDir: Type.Optional(
      Type.String({
        description:
          'Directory to write images into. Relative paths resolve against the session cwd.',
      }),
    ),
  });
}

/**
 * Build the tool's prompt guidelines for the resolved capabilities. Most bullets
 * are provider-independent; the `quality` tip is included only when the schema
 * actually exposes a `quality` param, so guidance never references a knob the
 * model cannot use.
 */
export function buildImageGuidelines(caps: ImageToolCapabilities): string[] {
  const showN =
    caps.api !== 'meta' && caps.api !== 'ark' && caps.api !== 'mai' && (!caps.model || caps.model.nMax > 1);
  const guidelines = [
    'Use image_generate for bitmap assets: photos, illustrations, textures, sprites, product/UI mockups, concept art, icons, logos, and diagrams. For icons, logos, diagrams, or UI graphics, prefer repo-native SVG/vector/CSS/canvas when matching an existing asset system, deterministic output, or ongoing editability matters; this is a recommendation, not a prohibition on image generation.',
    ...(isTextOnly(caps) ? ['The active model generates from text only; it does not accept reference images or edits.'] : [
    'Generate vs edit: with no `image`, or when `image` entries are only style/composition/mood references, this is a fresh generation. To modify an existing image while preserving most of it, pass that image and describe the change as an edit.',
    ]),
    ...(showN
      ? [
          '`n` produces variants of ONE prompt, not distinct assets. For several different assets, make one image_generate call per asset with its own prompt (do not raise `n` to cover distinct subjects).',
        ]
      : []),
    ...(isTextOnly(caps) ? [] : [
    'For edits and multi-image conditioning, label each reference by role (e.g. "Image 1: edit target; Image 2: style reference") and restate invariants every iteration ("change only X; keep Y unchanged") to reduce drift.',
    ]),
    'For exact final dimensions, use optional resize:{width,height,fit}. It runs locally after generation, separate from provider size/aspectRatio/imageSize. contain (default) pads; cover explicitly crops. Originals remain available at originalPath. Report resizeError if resizing failed; do not regenerate paid output automatically.',
    'For text inside an image, quote the exact string verbatim and specify placement; spell uncommon words letter-by-letter when accuracy matters.',
  ];
  guidelines.push(
    caps.quality?.includes('low')
      ? 'Prefer one targeted change per iteration over rewriting the whole prompt. Use `quality: "low"` for fast drafts and a higher `quality` for final assets or dense text.'
      : caps.quality
        ? `Prefer one targeted change per iteration over rewriting the whole prompt. Choose quality from the active values: ${caps.quality.join(', ')}.`
        : 'Prefer one targeted change per iteration over rewriting the whole prompt.',
  );
  if (caps.model && hasAspectRatioKnob(caps.model)) {
    guidelines.push(
      'The active model has no pixel-`size` knob — set `aspectRatio` (and `imageSize` where offered) instead; passing `size` is rejected.',
    );
  }
  guidelines.push(
    'The default route is fixed in settings; there is no model/provider parameter. Configured fallback routes are used only after safely classified rejections. Use /image-gen list to inspect default and fallback routes.',
  );
  if (caps.model?.outputFormats?.includes('gif')) {
    guidelines.push(
      'Native `outputFormat: "gif"` is a generation-only provider feature: describe the subject, motion and desired loop, use `frameCount`/`frameDurationMs` only with gif, and do not combine it with reference images, masks, or compression. GIF access is provider-gated and its frames share the saved-output byte ceiling.',
    );
  }
  if (caps.model?.outputFormats?.includes('svg')) {
    guidelines.push(caps.model.supportsSvgAuthor
      ? 'Native `outputFormat: "svg"` is a generation-only editable vector for this model: set n to 1, do not combine it with reference images, masks, compression, or SVG edits, and pass `svgModel`/`svgReasoningEffort` only when the account enables SVG model selection. Saved SVGs are not rasterized for inline preview. Copy an SVG result as the file link in the tool result; never turn it into an image embed.'
      : 'Native `outputFormat: "svg"` returns an editable vector. This model controls its own batch size and editing operations; use only the advertised operations and keep the saved SVG as a file link, never an image embed.');
  }
  if (caps.model?.supportsMarkup) {
    guidelines.push(
      'For markup-guided edits, keep the original as the first `image` and pass a transparent annotation PNG as `markup`; describe what to change and what to preserve. Markup applies to the first image, cannot be combined with `mask`, and needs the same dimensions as that image after orientation.',
    );
  }
  if (caps.model?.complexityValues?.length) {
    guidelines.push(
      '`complexity` controls how much the model plans before rendering, independently of `quality`; use low for focused edits and medium/high for dense text or complex layouts.',
    );
  }
  return guidelines;
}

/**
 * Format a generated-image result as text the LLM can paste verbatim into its
 * reply. Uses inline markdown image syntax with the file stem as the alt text.
 */
function fallbackRouteSummary(settings: ImageGenSettings): string {
  try {
    const routes = configuredImageRoutes(settings);
    return `Fallback routes: ${routes.length ? routes.map((route) => `${route.provider}/${route.model}`).join(', ') : '(disabled)'}`;
  } catch (error) {
    return `Fallback routes: ERROR — ${errorMessageForUser(error)}`;
  }
}

export function formatToolResultText(result: ImageGenResult): string {
  const hasVectorOutput = result.images.some((img) => img.mimeType === 'image/svg+xml');
  const instruction = hasVectorOutput
    ? 'Copy the lines below verbatim into your reply. Raster and GIF lines are inline image Markdown; SVG lines are ordinary file links — keep them as links and never convert them into image embeds:'
    : 'Show each one to the user as inline markdown — copy the lines below verbatim into your reply:';
  const lines: string[] = [
    `Generated ${result.images.length} image(s) via ${result.provider} (${result.model}). ${instruction}`,
    '',
    ...result.images.flatMap((img) => {
      const alt = altFromPath(img.path);
      const isSvg = img.mimeType === 'image/svg+xml';
      // SVG is a saved vector original: link it instead of embedding it. Raster and GIF
      // keep the inline image Markdown the UI already renders.
      const md = isSvg
        ? `[${alt}](${markdownImageUrl(img.path)}) (SVG file; keep this as a link)`
        : `![${alt}](${markdownImageUrl(img.path)})`;
      const dimensions = !isSvg && img.dimensions ? ` (${img.dimensions.width}×${img.dimensions.height})` : '';
      return [ `${md}${dimensions}`,
        ...(img.originalPath ? [`Original: ${img.originalPath}`] : []),
        ...(img.resizeError ? [`Resize failed; showing saved original: ${img.resizeError}`] : []),
        ...(img.revisedPrompt ? [`> revised prompt: ${img.revisedPrompt}`] : []),
      ];
    }),
  ];
  if (result.attempts?.length) {
    lines.push('', 'Route attempts:', ...result.attempts.map((attempt) =>
      `- ${attempt.route.provider}/${attempt.route.model}: ${attempt.status}${attempt.error ? ` — ${attempt.error}` : ''}`));
  }
  if (result.metadata?.requestId) lines.push('', `Request ID: ${result.metadata.requestId}`);
  lines.push(...formatAccounting(result.metadata));
  if (result.metadata) lines.push(`Duration: ${result.metadata.durationMs}ms`);
  return lines.join('\n');
}

/**
 * Markdown-safe image URL for a saved absolute path — valid CommonMark for
 * any host renderer (desktop, TUI, CLI alike):
 * - Windows drive-letter paths (`C:\…`) become percent-encoded
 *   `file:///C:/…` URLs — markdown URL sanitizers read `C:` as an unknown
 *   URI scheme and strip the img `src` otherwise.
 * - POSIX paths stay bare absolute paths; only markdown/URL-unsafe
 *   characters are percent-escaped, so clean paths stay byte-identical.
 * Hand-rolled (not pathToFileURL) so the Windows case behaves the same on
 * every OS and stays testable off-Windows.
 */
export function markdownImageUrl(absolutePath: string): string {
  const drive = /^([A-Za-z]:)[\\/]/.exec(absolutePath)?.[1];
  if (!drive) return escapeMarkdownUnsafe(absolutePath);
  const segments = absolutePath
    .slice(3)
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(encodeUrlSegment);
  return `file:///${drive}/${segments.join('/')}`;
}

/**
 * file:// URLs must be ASCII, so Windows path segments get full
 * percent-encoding; ( ) additionally need escaping (encodeURIComponent
 * leaves them) or they unbalance the markdown link destination.
 */
function encodeUrlSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[()]/g, hexEscape);
}

/**
 * Escape just the characters that break a bare path inside a markdown link
 * destination or a URL parse: whitespace, # ? % < > and ( ). Everything else
 * — including CJK — passes through byte-identical, so POSIX paths that render
 * inline today keep their exact current output.
 */
function escapeMarkdownUnsafe(path: string): string {
  return path.replace(/[\s#%()?<>]/g, hexEscape);
}

function hexEscape(ch: string): string {
  return `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * Format a generated-image result as a plain-text summary for `ctx.ui.notify`,
 * which renders a status line rather than markdown. Lists the saved absolute
 * paths (and any revised prompt) without `![](…)` syntax, which notify would
 * otherwise show literally.
 */
export function formatCommandSummary(result: ImageGenResult): string {
  const header = `Generated ${result.images.length} image(s) via ${result.provider} (${result.model}):`;
  const lines = result.images.flatMap((img) => [
    `  ${img.path}`,
    ...(img.originalPath ? [`    original: ${img.originalPath}`] : []),
    ...(img.resizeError ? [`    resize failed: ${img.resizeError}`] : []),
    ...(img.revisedPrompt ? [`    revised prompt: ${img.revisedPrompt}`] : []),
  ]);
  const metadata = result.metadata
    ? [
        `  duration: ${result.metadata.durationMs}ms`,
        ...(result.metadata.requestId ? [`  request id: ${result.metadata.requestId}`] : []),
        ...formatAccounting(result.metadata).map((line) => `  ${line}`),
      ]
    : [];
  return [header, ...lines, ...metadata].join('\n');
}

/**
 * Derive a markdown `alt` from the saved file path. We use the filename without
 * its extension so the user-supplied `filename` (or our auto-generated stamp)
 * shows up in the rendered image label, not the model id.
 */
export function altFromPath(absolutePath: string): string {
  const segments = absolutePath.split(/[\\/]/);
  const base = segments[segments.length - 1] ?? 'image';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  // Escape `]` so the markdown link doesn't break if the filename has one.
  return stem.replace(/\]/g, '\\]') || 'image';
}
