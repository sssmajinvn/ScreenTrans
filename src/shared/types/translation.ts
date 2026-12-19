export type ProviderId = 'google' | 'azure' | 'local-llm';
export type TranslationSourceTag = 'G' | 'AZ' | 'LOCAL' | 'CACHE';
export type RoutingMode =
  | 'round-robin'
  | 'google-only'
  | 'azure-only'
  | 'local-only'
  | 'local-with-cloud-fallback';

export interface TranslationRequest {
  text: string;
  sourceLang: string;
  targetLang: string;
  signal?: AbortSignal;
}

export interface ProviderTranslationOutput {
  translatedText: string;
  detectedSourceLang?: string;
  latencyMs: number;
  promptCachedTokens?: number;
}

export interface TranslationResult {
  translatedText: string;
  sourceText: string;
  detectedSourceLang?: string;
  provider: TranslationSourceTag;
  latencyMs: number;
  charCount: number;
  fromCache: boolean;
  promptCachedTokens?: number;
}

export interface ProviderHealth {
  id: ProviderId;
  configured: boolean;
  available: boolean;
  cooldownUntil: number | null;
  lastError?: string;
}

export type LocalLlmStatus = 'stopped' | 'starting' | 'ready' | 'error';

export interface LocalLlmRuntimeState {
  status: LocalLlmStatus;
  port: number;
  lastError?: string;
  lastTtftMs?: number;
  lastCacheHitTokens?: number;
}

export interface ITranslatorProvider {
  readonly id: ProviderId;
  isConfigured(): boolean;
  translate(req: TranslationRequest): Promise<ProviderTranslationOutput>;
  translateStream?(
    req: TranslationRequest,
    onDelta: (partialText: string) => void
  ): Promise<ProviderTranslationOutput>;
}
