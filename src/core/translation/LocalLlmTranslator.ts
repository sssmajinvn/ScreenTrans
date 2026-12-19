import type {
  ITranslatorProvider,
  ProviderTranslationOutput,
  TranslationRequest
} from '@shared/types/translation';
import type { LocalLlmServerManager } from './LocalLlmServerManager';
import {
  combineAbortSignals,
  TranslatorProviderError
} from './TranslatorError';

const LANGUAGE_NAME_MAP: Record<string, string> = {
  vi: 'Vietnamese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  'zh-hans': 'Simplified Chinese',
  'zh-hant': 'Traditional Chinese',
  'zh-cn': 'Simplified Chinese',
  'zh-tw': 'Traditional Chinese',
  auto: 'the detected source language'
};

function formatLangLabel(code: string): string {
  return LANGUAGE_NAME_MAP[code.trim().toLowerCase()] ?? code;
}

interface LlamaStreamChunk {
  choices?: Array<{
    delta?: { content?: string };
    message?: { content?: string };
    finish_reason?: string | null;
  }>;
  timings?: {
    cache_n?: number;
  };
}

/**
 * Local LLM translation provider backed by a persistent llama-server.exe instance.
 * Enforces an immutable system prompt prefix and slot-0 KV prompt caching.
 */
export class LocalLlmTranslator implements ITranslatorProvider {
  readonly id = 'local-llm' as const;
  private readonly serverManager: LocalLlmServerManager;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    serverManager: LocalLlmServerManager,
    options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
  ) {
    this.serverManager = serverManager;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return this.serverManager.isConfigured();
  }

  async translate(req: TranslationRequest): Promise<ProviderTranslationOutput> {
    return this.executeCompletion(req);
  }

  async translateStream(
    req: TranslationRequest,
    onDelta: (partialText: string) => void
  ): Promise<ProviderTranslationOutput> {
    return this.executeCompletion(req, onDelta);
  }

  private async executeCompletion(
    req: TranslationRequest,
    onProgress?: (partialText: string) => void
  ): Promise<ProviderTranslationOutput> {
    if (!this.isConfigured()) {
      throw new TranslatorProviderError(
        'local-llm',
        'auth_or_quota',
        'Local LLM chưa được cấu hình hoặc thiếu file model/llama-server.exe'
      );
    }

    if (!this.serverManager.isReady()) {
      await this.serverManager.start();
    }

    const cfg = this.serverManager.getConfig();
    const useStream = cfg.enableStreaming && typeof onProgress === 'function';
    const start = performance.now();
    const { signal, cleanup, wasTimeout } = combineAbortSignals(req.signal, this.timeoutMs);

    try {
      const targetName = formatLangLabel(req.targetLang);
      const sourceClause =
        req.sourceLang && req.sourceLang !== 'auto'
          ? ` from ${formatLangLabel(req.sourceLang)}`
          : '';

      const response = await this.fetchImpl(
        `http://127.0.0.1:${cfg.port}/v1/chat/completions`,
        {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [
              // Immutable System Prompt keeps 100% KV-cache prefix match across requests
              { role: 'system', content: cfg.systemPrompt },
              {
                role: 'user',
                content: `Translate${sourceClause} to ${targetName}:\n${req.text}`
              }
            ],
            stream: useStream,
            cache_prompt: cfg.promptCaching,
            id_slot: 0,
            temperature: 0.1,
            top_p: 0.9,
            repeat_penalty: 1.05,
            max_tokens: 256,
            stop: ['\n\nNote:', '\n\nExplanation:']
          })
        }
      );

      if (!response.ok) {
        throw new TranslatorProviderError(
          'local-llm',
          response.status >= 500 ? 'server' : 'invalid_response',
          `Local LLM HTTP ${response.status}`,
          response.status
        );
      }

      if (useStream && response.body) {
        return await this.consumeSseStream(response.body, start, onProgress);
      }

      const data = (await response.json()) as LlamaStreamChunk;
      const content = this.cleanOutput(data.choices?.[0]?.message?.content ?? '');
      if (!content) {
        throw new TranslatorProviderError(
          'local-llm',
          'invalid_response',
          'Local LLM returned empty translation'
        );
      }

      const latencyMs = Math.round(performance.now() - start);
      const cachedTokens = data.timings?.cache_n;
      this.serverManager.recordMetrics(latencyMs, cachedTokens);

      return {
        translatedText: content,
        latencyMs,
        promptCachedTokens: cachedTokens
      };
    } catch (err) {
      if (err instanceof TranslatorProviderError) {
        throw err;
      }
      if (req.signal?.aborted && !wasTimeout()) {
        throw new TranslatorProviderError('local-llm', 'aborted', 'Local LLM request aborted');
      }
      if (wasTimeout()) {
        throw new TranslatorProviderError(
          'local-llm',
          'timeout',
          `Local LLM timed out after ${this.timeoutMs}ms`
        );
      }
      throw new TranslatorProviderError(
        'local-llm',
        'network',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      cleanup();
    }
  }

  private async consumeSseStream(
    body: ReadableStream<Uint8Array>,
    startMs: number,
    onProgress: (partialText: string) => void
  ): Promise<ProviderTranslationOutput> {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuffer = '';
    let accumulated = '';
    let ttftMs: number | undefined;
    let cachedTokens: number | undefined;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;

          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;

          let parsed: LlamaStreamChunk;
          try {
            parsed = JSON.parse(dataStr) as LlamaStreamChunk;
          } catch {
            continue;
          }

          if (parsed.timings?.cache_n !== undefined) {
            cachedTokens = parsed.timings.cache_n;
          }

          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            if (ttftMs === undefined) {
              ttftMs = Math.round(performance.now() - startMs);
            }
            accumulated += delta;
            onProgress(this.cleanPartialOutput(accumulated));
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const finalText = this.cleanOutput(accumulated);
    if (!finalText) {
      throw new TranslatorProviderError(
        'local-llm',
        'invalid_response',
        'Local LLM stream produced empty output'
      );
    }

    const latencyMs = Math.round(performance.now() - startMs);
    this.serverManager.recordMetrics(ttftMs, cachedTokens);

    return {
      translatedText: finalText,
      latencyMs,
      promptCachedTokens: cachedTokens
    };
  }

  private cleanPartialOutput(text: string): string {
    return text.replace(/^\s+/, '');
  }

  private cleanOutput(text: string): string {
    return text.trim().replace(/^["']|["']$/g, '').trim();
  }
}
