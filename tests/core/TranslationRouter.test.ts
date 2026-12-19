import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TranslationCache } from '@core/cache/TranslationCache';
import { QuotaTracker } from '@core/translation/QuotaTracker';
import { TranslationRouter } from '@core/translation/TranslationRouter';
import { TranslatorProviderError } from '@core/translation/TranslatorError';
import type { ITranslatorProvider, ProviderTranslationOutput, TranslationRequest } from '@shared/types/translation';

class MockProvider implements ITranslatorProvider {
  readonly id: 'google' | 'azure';
  calls = 0;
  configured = true;
  failWith: TranslatorProviderError | null = null;
  delayMs = 0;
  translateStream?: (
    req: TranslationRequest,
    onDelta: (partialText: string) => void
  ) => Promise<ProviderTranslationOutput>;

  constructor(id: 'google' | 'azure') {
    this.id = id;
  }

  isConfigured(): boolean {
    return this.configured;
  }

  async translate(req: TranslationRequest): Promise<ProviderTranslationOutput> {
    this.calls++;
    if (this.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs);
        req.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new TranslatorProviderError(this.id, 'aborted', 'Aborted'));
        });
      });
    }
    if (this.failWith) {
      throw this.failWith;
    }
    return {
      translatedText: `[${this.id}] ${req.text}`,
      latencyMs: 15
    };
  }
}

describe('TranslationRouter', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setup(nowMs = 1_000_000) {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-router-'));
    tempDirs.push(dir);
    let currentTime = nowMs;

    const google = new MockProvider('google');
    const azure = new MockProvider('azure');
    const cache = new TranslationCache({ userDataDir: dir, persistToDisk: false });
    const quota = new QuotaTracker(dir);
    const router = new TranslationRouter({
      google,
      azure,
      cache,
      quota,
      cooldownMs: 60_000,
      now: () => currentTime
    });

    return {
      google,
      azure,
      cache,
      quota,
      router,
      advanceTime: (ms: number) => {
        currentTime += ms;
      }
    };
  }

  it('alternates Google and Azure in round-robin mode and returns cache hits on repeats', async () => {
    const { google, azure, router, quota } = setup();

    const r1 = await router.translate({ text: 'Line one', sourceLang: 'en', targetLang: 'vi' }, 'round-robin');
    const r2 = await router.translate({ text: 'Line two', sourceLang: 'en', targetLang: 'vi' }, 'round-robin');
    const r3 = await router.translate({ text: 'Line one', sourceLang: 'en', targetLang: 'vi' }, 'round-robin');

    expect(r1.provider).toBe('G');
    expect(r2.provider).toBe('AZ');
    expect(r3.provider).toBe('CACHE');
    expect(r3.fromCache).toBe(true);
    expect(google.calls).toBe(1);
    expect(azure.calls).toBe(1);
    expect(quota.getStats().azureCharsUsed).toBe('Line two'.length);
    expect(quota.getStats().cacheHitsCount).toBe(1);
  });

  it('fails over immediately to Azure and cools down Google on HTTP 429', async () => {
    const { google, router, advanceTime } = setup();
    google.failWith = new TranslatorProviderError('google', 'rate_limit', 'HTTP 429', 429);

    const r1 = await router.translate({ text: 'Attack now!', sourceLang: 'en', targetLang: 'vi' }, 'round-robin');
    expect(r1.provider).toBe('AZ');

    // During 60s cooldown, Google should be skipped entirely
    const r2 = await router.translate({ text: 'Defend!', sourceLang: 'en', targetLang: 'vi' }, 'round-robin');
    expect(r2.provider).toBe('AZ');
    expect(google.calls).toBe(1);

    // Recover Google after cooldown expires
    google.failWith = null;
    advanceTime(61_000);
    const health = router.getHealth();
    expect(health.find((h) => h.id === 'google')?.available).toBe(true);
  });

  it('propagates AbortController cancellation without triggering fallback or cooldown', async () => {
    const { google, azure, router } = setup();
    google.delayMs = 500;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);

    await expect(
      router.translate(
        { text: 'Wait for it', sourceLang: 'en', targetLang: 'vi', signal: controller.signal },
        'round-robin'
      )
    ).rejects.toThrow();

    expect(azure.calls).toBe(0);
    expect(router.getHealth().find((h) => h.id === 'google')?.available).toBe(true);
  });

  it('prefers local-llm in local-with-cloud-fallback and falls back to Google if local fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-local-router-'));
    tempDirs.push(dir);

    const google = new MockProvider('google');
    const azure = new MockProvider('azure');
    const localLlm = new MockProvider('google');
    Object.defineProperty(localLlm, 'id', { value: 'local-llm' });
    localLlm.translateStream = async (_req, onDelta) => {
      localLlm.calls++;
      if (localLlm.failWith) throw localLlm.failWith;
      onDelta('Xin ');
      onDelta('Xin chào');
      return { translatedText: 'Xin chào', latencyMs: 12, promptCachedTokens: 50 };
    };

    const router = new TranslationRouter({
      google,
      azure,
      localLlm,
      cache: new TranslationCache({ userDataDir: dir, persistToDisk: false }),
      quota: new QuotaTracker(dir)
    });

    const partials: string[] = [];
    const r1 = await router.translate(
      { text: 'Hello', sourceLang: 'en', targetLang: 'vi' },
      'local-with-cloud-fallback',
      (p) => partials.push(p)
    );
    expect(r1.provider).toBe('LOCAL');
    expect(partials).toEqual(['Xin ', 'Xin chào']);

    localLlm.failWith = new TranslatorProviderError('local-llm', 'network', 'Down');
    const r2 = await router.translate(
      { text: 'Goodbye', sourceLang: 'en', targetLang: 'vi' },
      'local-with-cloud-fallback'
    );
    expect(r2.provider).toBe('G');
  });
});
