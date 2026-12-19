import type {
  ITranslatorProvider,
  ProviderTranslationOutput,
  TranslationRequest
} from '@shared/types/translation';
import {
  combineAbortSignals,
  TranslatorProviderError
} from './TranslatorError';

const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

function mapToGoogleLang(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower === 'zh-hans' || lower === 'zh-cn') return 'zh-CN';
  if (lower === 'zh-hant' || lower === 'zh-tw') return 'zh-TW';
  if (lower.includes('-')) return lower.split('-')[0] ?? lower;
  return lower;
}

export class GoogleTranslator implements ITranslatorProvider {
  readonly id = 'google' as const;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}) {
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return true;
  }

  async translate(req: TranslationRequest): Promise<ProviderTranslationOutput> {
    const start = performance.now();
    const { signal, cleanup, wasTimeout } = combineAbortSignals(req.signal, this.timeoutMs);

    try {
      const params = new URLSearchParams({
        client: 'gtx',
        sl: req.sourceLang === 'auto' ? 'auto' : mapToGoogleLang(req.sourceLang),
        tl: mapToGoogleLang(req.targetLang),
        dt: 't',
        q: req.text
      });

      const response = await this.fetchImpl(`${GOOGLE_ENDPOINT}?${params.toString()}`, {
        method: 'GET',
        signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameLensTranslator/1.0'
        }
      });

      if (!response.ok) {
        if (response.status === 429 || response.status === 403) {
          throw new TranslatorProviderError(
            'google',
            'rate_limit',
            `Google rate-limited (HTTP ${response.status})`,
            response.status
          );
        }
        throw new TranslatorProviderError(
          'google',
          response.status >= 500 ? 'server' : 'invalid_response',
          `Google HTTP ${response.status}`,
          response.status
        );
      }

      const data: unknown = await response.json();
      const parsed = this.parseResponse(data);
      const latencyMs = Math.round(performance.now() - start);

      return {
        translatedText: parsed.translatedText,
        detectedSourceLang: parsed.detectedSourceLang,
        latencyMs
      };
    } catch (err) {
      if (err instanceof TranslatorProviderError) {
        throw err;
      }
      if (req.signal?.aborted && !wasTimeout()) {
        throw new TranslatorProviderError('google', 'aborted', 'Google request aborted');
      }
      if (wasTimeout()) {
        throw new TranslatorProviderError(
          'google',
          'timeout',
          `Google request timed out after ${this.timeoutMs}ms`
        );
      }
      throw new TranslatorProviderError(
        'google',
        'network',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      cleanup();
    }
  }

  private parseResponse(data: unknown): {
    translatedText: string;
    detectedSourceLang?: string;
  } {
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new TranslatorProviderError(
        'google',
        'invalid_response',
        'Unexpected Google Translate response shape'
      );
    }

    const segments = data[0] as unknown[];
    const parts: string[] = [];
    for (const seg of segments) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        parts.push(seg[0]);
      }
    }

    const translatedText = parts.join('').trim();
    if (!translatedText) {
      throw new TranslatorProviderError(
        'google',
        'invalid_response',
        'Google Translate returned empty translation'
      );
    }

    const detectedSourceLang = typeof data[2] === 'string' ? data[2] : undefined;
    return { translatedText, detectedSourceLang };
  }
}
