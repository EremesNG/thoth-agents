import type { GenerateImageParams, ImageModelCapabilities, ResolvedImageInput } from './image.js';

export type ApiStyle =
  | 'openai'
  | 'gemini'
  | 'dashscope'
  | 'openrouter'
  | 'cloudflare'
  | 'ark'
  | 'meta'
  | 'mai'
  | 'codex'
  | 'bfl'
  | 'adobe-firefly'
  | 'stability'
  | 'ideogram'
  | 'minimax'
  | 'kling'
  | 'krea'
  | 'together'
  | 'recraft'
  /** Thoth: served by Pi's own image registry. */
  | 'pi';
export type CustomApiStyle = Exclude<ApiStyle, 'codex' | 'pi'>;

/** A user-defined image-generation provider. */
export type CustomProviderAuth =
  | { type: 'bearer' }
  | { type: 'header'; header: string }
  | { type: 'none' };

/** Resolved provider entry: either a built-in or a custom one. */
export type ResolvedProvider = {
  /** Provider key as referenced by the user (e.g. "openai", "my-stable-diffusion"). */
  id: string;
  api: ApiStyle;
  baseUrl: string;
  apiKey?: string;
  /** OAuth client secret or equivalent second credential for server-to-server auth. */
  apiSecret?: string;
  /** Pre-acquired provider access token, when credentials are managed externally. */
  accessToken?: string;
  headers?: Record<string, string>;
  /** Authentication behavior selected by a user-facing provider route. */
  authMode?: 'auto' | 'oauth' | 'api-key';
  /** Credential wire policy; Azure's built-in route uses an api-key header. */
  customAuth?: CustomProviderAuth;
  /** Display label. */
  name: string;
  /** True for built-in providers (openai/gemini/dashscope/openrouter). */
  builtIn: boolean;
};

/** Adapter interface implemented by each api shape. */
export type ImageProviderAdapter = {
  generate(
    provider: ResolvedProvider,
    remoteModelId: string,
    params: GenerateImageParams,
    fetchImpl: typeof fetch,
    signal?: AbortSignal,
    inputs?: ResolvedImageInput[],
    runtime?: ImageProviderRuntime,
  ): Promise<RawImageResult[]>;
};

/** Structural catalog DTOs keep the portable declarations independent of optional Pi peers. */
export type ImageCostRates = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type ImagePricingModel = {
  id: string;
  provider: string;
  baseUrl?: string;
  input?: readonly string[];
  cost?: ImageCostRates & { tiers?: Array<ImageCostRates & { inputTokensAbove: number }> };
  /** Trusted host attestation, not inferred from stock catalog rates or supplied by model arguments. */
  costCompatibility?: 'complete-four-bucket-token-pricing';
};

type PiImageContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

/** Narrow Pi model-registry contract used for subscription OAuth and optional image pricing. */
export type ImageModelRegistry = {
  getAvailable(): Array<{ id: string; provider: string; baseUrl?: string }>;
  /** Modern Pi image catalog lookup; chat-model prices are never substituted. */
  findOfType?(type: 'image', provider: string, id: string): ImagePricingModel | undefined;
  getModelOfType?(type: 'image', provider: string, id: string): ImagePricingModel | undefined;
  /** Pi 1.11+: generate with a registry image model. Never rejects. */
  generateImages?(
    model: ImagePricingModel,
    context: { input: PiImageContent[] },
    options: { signal?: AbortSignal; size?: string; aspectRatio?: string },
  ): Promise<{
    stopReason: 'stop' | 'error' | 'aborted';
    errorMessage?: string;
    output: PiImageContent[];
  }>;
  /** Resolve the active provider credential, including OAuth refresh when configured. */
  getApiKeyForProvider?(provider: string): Promise<string | undefined>;
  /** Report whether a concrete provider model is currently backed by OAuth. */
  isUsingOAuth?(model: { id: string; provider: string; baseUrl?: string }): boolean;
  getApiKeyAndHeaders(model: {
    id: string;
    provider: string;
    baseUrl?: string;
  }): Promise<{
    ok: boolean;
    apiKey?: string;
    headers?: Record<string, string>;
    error?: string;
  }>;
};

export type ImageProviderRuntime = {
  modelRegistry?: ImageModelRegistry;
  /** Frozen route capability contract for this request; adapters may use it for output bounds. */
  capabilities?: ImageModelCapabilities;
  mask?: ResolvedImageInput;
  /** Transparent annotation layer for markup-guided edits; never combined with mask. */
  markup?: ResolvedImageInput;
};

export type RawGenerationMetadata = {
  requestId?: string;
  /** Unix seconds from OpenRouter's top-level `expires_at` when supplied. */
  expiresAt?: number;
  usage?: Record<string, number>;
  cost?: number;
};

export type RawImageResult = {
  /** Either base64 image bytes or a URL to fetch. Output may be raster, GIF or SVG. */
  data: { kind: 'base64'; bytes: string; mimeType?: string } | { kind: 'url'; url: string };
  revisedPrompt?: string;
  metadata?: RawGenerationMetadata;
};
