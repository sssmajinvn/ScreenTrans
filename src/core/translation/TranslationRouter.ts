import type {
  ITranslatorProvider,
  ProviderHealth,
  ProviderId,
  RoutingMode,
  TranslationRequest,
  TranslationResult,
  TranslationSourceTag
} from '@shared/types/translation';
import type { TranslationCache } from '../cache/TranslationCache';
import type { QuotaTracker } from './QuotaTracker';
import { TranslatorProviderError } from './TranslatorError';

export interface TranslationRouterOptions {
  google: ITranslatorProvider;
  azure: ITranslatorProvider;
  localLlm?: ITranslatorProvider;
  cache: TranslationCache;
  quota: QuotaTracker;
  cooldownMs?: number;
  now?: () => number;
}

function providerTagFor(id: ProviderId): TranslationSourceTag {
  if (id === 'google') return 'G';
  if (id === 'azure') return 'AZ';
  return 'LOCAL';
}

/**
 * Coordinates Cache lookup, Round-Robin / Local-First provider selection,
 * token streaming, Auto-Fallback on errors, cooldowns, and Azure quota protection.
 */
export class TranslationRouter {
  private readonly providers: Partial<Record<ProviderId, ITranslatorProvider>>;
  private readonly cache: TranslationCache;
  private readonly quota: QuotaTracker;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  private roundRobinIndex = 0;
  private cooldownUntil: Record<ProviderId, number | null> = {
    google: null,
    azure: null,
    'local-llm': null
  };
  private lastError: Record<ProviderId, string | undefined> = {
    google: undefined,
    azure: undefined,
    'local-llm': undefined
  };

  constructor(options: TranslationRouterOptions) {
    this.providers = {
      google: options.google,
      azure: options.azure,
      'local-llm': options.localLlm
    };
    this.cache = options.cache;
    this.quota = options.quota;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  getHealth(): ProviderHealth[] {
    const t = this.now();
    const ids: ProviderId[] = ['local-llm', 'google', 'azure'];
    return ids.map((id) => {
      const provider = this.providers[id];
      const configured = provider ? provider.isConfigured() : false;
      const cd = this.cooldownUntil[id];
      const inCooldown = cd !== null && t < cd;
      if (cd !== null && !inCooldown) {
        this.cooldownUntil[id] = null;
      }
      return {
        id,
        configured,
        available: configured && !inCooldown,
        cooldownUntil: inCooldown ? cd : null,
        lastError: this.lastError[id]
      };
    });
  }

  async translate(
    req: TranslationRequest,
    mode: RoutingMode,
    onStreamProgress?: (partialText: string, providerTag: TranslationSourceTag) => void
  ): Promise<TranslationResult> {
    const trimmed = req.text.trim();
    if (!trimmed) {
      throw new Error('Cannot translate empty text');
    }

    const cached = this.cache.get(req.sourceLang, req.targetLang, trimmed);
    if (cached) {
      this.quota.recordCacheHit();
      return {
        translatedText: cached.translatedText,
        sourceText: trimmed,
        detectedSourceLang: cached.detectedSourceLang,
        provider: 'CACHE',
        latencyMs: 0,
        charCount: trimmed.length,
        fromCache: true
      };
    }

    const order = this.selectProviderOrder(mode, trimmed.length);
    if (order.length === 0) {
      throw new Error('No translation provider is currently configured or available');
    }

    const errors: string[] = [];
    for (const providerId of order) {
      if (req.signal?.aborted) {
        throw new Error('Translation aborted');
      }

      const provider = this.providers[providerId];
      if (!provider) continue;

      const tag = providerTagFor(providerId);
      try {
        const output =
          onStreamProgress && provider.translateStream
            ? await provider.translateStream({ ...req, text: trimmed }, (partial) =>
                onStreamProgress(partial, tag)
              )
            : await provider.translate({ ...req, text: trimmed });

        this.cooldownUntil[providerId] = null;
        this.lastError[providerId] = undefined;

        if (providerId === 'azure') {
          this.quota.recordAzureUsage(trimmed.length);
        } else if (providerId === 'local-llm') {
          this.quota.recordLocalUsage();
        } else {
          this.quota.recordGoogleUsage();
        }

        this.cache.set(req.sourceLang, req.targetLang, trimmed, {
          translatedText: output.translatedText,
          detectedSourceLang: output.detectedSourceLang,
          originalProvider: tag,
          cachedAt: this.now()
        });

        return {
          translatedText: output.translatedText,
          sourceText: trimmed,
          detectedSourceLang: output.detectedSourceLang,
          provider: tag,
          latencyMs: output.latencyMs,
          charCount: trimmed.length,
          fromCache: false,
          promptCachedTokens: output.promptCachedTokens
        };
      } catch (err) {
        if (
          req.signal?.aborted ||
          (err instanceof TranslatorProviderError && err.kind === 'aborted')
        ) {
          throw err;
        }

        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${providerId}: ${msg}`);
        this.lastError[providerId] = msg;

        if (err instanceof TranslatorProviderError && err.shouldTriggerCooldown) {
          this.cooldownUntil[providerId] = this.now() + this.cooldownMs;
        }
      }
    }

    throw new Error(`All translation providers failed (${errors.join(' | ')})`);
  }

  private selectProviderOrder(mode: RoutingMode, charCount: number): ProviderId[] {
    if (mode === 'google-only') {
      return this.providers.google?.isConfigured() ? ['google'] : [];
    }
    if (mode === 'azure-only') {
      return this.providers.azure?.isConfigured() && this.quota.hasAzureQuotaFor(charCount)
        ? ['azure']
        : [];
    }
    if (mode === 'local-only') {
      return this.providers['local-llm']?.isConfigured() ? ['local-llm'] : [];
    }
    if (mode === 'local-with-cloud-fallback') {
      const candidates: ProviderId[] = ['local-llm', 'google', 'azure'];
      const eligible = candidates.filter((id) => this.isEligible(id, charCount));
      if (eligible.length > 0) return eligible;
      return candidates.filter((id) => {
        const p = this.providers[id];
        if (!p?.isConfigured()) return false;
        if (id === 'azure' && !this.quota.hasAzureQuotaFor(charCount)) return false;
        return true;
      });
    }

    // Round-Robin (Google <-> Azure) with Auto-Fallback
    const canGoogle = this.isEligible('google', charCount);
    const canAzure = this.isEligible('azure', charCount);

    const sequence: ProviderId[] =
      this.roundRobinIndex % 2 === 0 ? ['google', 'azure'] : ['azure', 'google'];
    this.roundRobinIndex = (this.roundRobinIndex + 1) % 2;

    const eligible = sequence.filter((id) =>
      id === 'google' ? canGoogle : canAzure
    );

    if (eligible.length > 0) {
      return eligible;
    }

    return sequence.filter((id) => {
      const p = this.providers[id];
      if (!p?.isConfigured()) return false;
      if (id === 'azure' && !this.quota.hasAzureQuotaFor(charCount)) return false;
      return true;
    });
  }

  private isEligible(id: ProviderId, charCount: number): boolean {
    const provider = this.providers[id];
    if (!provider?.isConfigured()) return false;
    if (id === 'azure' && !this.quota.hasAzureQuotaFor(charCount)) return false;

    const cd = this.cooldownUntil[id];
    if (cd !== null && this.now() < cd) {
      return false;
    }
    if (cd !== null && this.now() >= cd) {
      this.cooldownUntil[id] = null;
    }
    return true;
  }
}
