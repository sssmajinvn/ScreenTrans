import { describe, expect, it, vi } from 'vitest';
import { LocalLlmServerManager } from '@core/translation/LocalLlmServerManager';
import { LocalLlmTranslator } from '@core/translation/LocalLlmTranslator';
import { DEFAULT_APP_CONFIG } from '@shared/types/config';

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

describe('LocalLlmTranslator (Unit)', () => {
  it('streams SSE tokens incrementally and sends immutable system prompt with cache_prompt + id_slot 0', async () => {
    const serverManager = new LocalLlmServerManager({
      initialConfig: DEFAULT_APP_CONFIG.localLlm
    });
    vi.spyOn(serverManager, 'isConfigured').mockReturnValue(true);
    vi.spyOn(serverManager, 'isReady').mockReturnValue(true);

    let capturedBody: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return makeSseResponse([
        'data: {"choices":[{"delta":{"content":"Xin "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"chào "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"anh hùng!"}}],"timings":{"cache_n":64}}\n\n',
        'data: [DONE]\n\n'
      ]);
    };

    const translator = new LocalLlmTranslator(serverManager, { fetchImpl: mockFetch });
    const partials: string[] = [];
    const output = await translator.translateStream(
      { text: 'Hello, hero!', sourceLang: 'en', targetLang: 'vi' },
      (partial) => partials.push(partial)
    );

    expect(partials).toEqual(['Xin ', 'Xin chào ', 'Xin chào anh hùng!']);
    expect(output.translatedText).toBe('Xin chào anh hùng!');
    expect(output.promptCachedTokens).toBe(64);
    expect(capturedBody['cache_prompt']).toBe(true);
    expect(capturedBody['id_slot']).toBe(0);
    expect(capturedBody['stream']).toBe(true);

    const messages = capturedBody['messages'] as Array<{ role: string; content: string }>;
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toBe(DEFAULT_APP_CONFIG.localLlm.systemPrompt);
  });
});
