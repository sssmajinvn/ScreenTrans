import type {
  ITranslatorProvider,
  ProviderTranslationOutput,
  TranslationRequest
} from '@shared/types/translation';
import {
  combineAbortSignals,
  TranslatorProviderError
} from './TranslatorError';

const AZURE_ENDPOINT = 'https://api.cognitive.microsofttranslator.com/translate';

function mapToAzureLang(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower === 'zh-cn') return 'zh-Hans';
  if (lower === 'zh-tw') return 'zh-Hant';
  if (lower === 'ja-jp') return 'ja';
  if (lower === 'en-us' || lower === 'en-gb') return 'en';
  if (lower === 'ko-kr') return 'ko';
  return lang;
}

export interface AzureCredentials {
  apiKey: string;
  region: string;
}

export class AzureTranslator implements ITranslatorProvider {
  readonly id = 'azure' as const;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private credentials: AzureCredentials;

  constructor(
    credentials: AzureCredentials,
    options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
  ) {
    this.credentials = credentials;
    this.timeoutMs = options.timeoutMs ?? 3500;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  updateCredentials(credentials: AzureCredentials): void {
    this.credentials = credentials;
  }

  isConfigured(): boolean {
    return (
      this.credentials.apiKey.trim().length > 0 &&
      this.credentials.region.trim().length > 0
    );
  }

  async translate(req: TranslationRequest): Promise<ProviderTranslationOutput> {
    if (!this.isConfigured()) {
      throw new TranslatorProviderError(
        'azure',
        'auth_or_quota',
        'Azure Translator API Key or Region is not configured'
      );
    }

    const start = performance.now();
    const { signal, cleanup, wasTimeout } = combineAbortSignals(req.signal, this.timeoutMs);

    try {
      const params = new URLSearchParams({
        'api-version': '3.0',
        to: mapToAzureLang(req.targetLang)
      });
      if (req.sourceLang && req.sourceLang !== 'auto') {
        params.set('from', mapToAzureLang(req.sourceLang));
      }

      const response = await this.fetchImpl(`${AZURE_ENDPOINT}?${params.toString()}`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': this.credentials.apiKey.trim(),
          'Ocp-Apim-Subscription-Region': this.credentials.region.trim()
        },
        body: JSON.stringify([{ Text: req.text }])
      });

      if (!response.ok) {
        if (response.status === 429) {
          throw new TranslatorProviderError(
            'azure',
            'rate_limit',
            'Azure rate-limit exceeded (HTTP 429)',
            429
          );
        }
        if (response.status === 401 || response.status === 403) {
          throw new TranslatorProviderError(
            'azure',
            'auth_or_quota',
            `Azure auth/quota rejected (HTTP ${response.status})`,
            response.status
          );
        }
        throw new TranslatorProviderError(
          'azure',
          response.status >= 500 ? 'server' : 'invalid_response',
          `Azure HTTP ${response.status}`,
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
        throw new TranslatorProviderError('azure', 'aborted', 'Azure request aborted');
      }
      if (wasTimeout()) {
        throw new TranslatorProviderError(
          'azure',
          'timeout',
          `Azure request timed out after ${this.timeoutMs}ms`
        );
      }
      throw new TranslatorProviderError(
        'azure',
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
    if (!Array.isArray(data) || data.length === 0) {
      throw new TranslatorProviderError(
        'azure',
        'invalid_response',
        'Unexpected Azure Translator response shape'
      );
    }

    const first = data[0] as {
      detectedLanguage?: { language?: string };
      translations?: Array<{ text?: string }>;
    };
    const text = first?.translations?.[0]?.text?.trim();
    if (!text) {
      throw new TranslatorProviderError(
        'azure',
        'invalid_response',
        'Azure Translator returned empty translation'
      );
    }

    return {
      translatedText: text,
      detectedSourceLang: first.detectedLanguage?.language
    };
  }
}
