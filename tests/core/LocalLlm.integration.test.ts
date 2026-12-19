import { existsSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { LocalLlmServerManager } from '@core/translation/LocalLlmServerManager';
import { LocalLlmTranslator } from '@core/translation/LocalLlmTranslator';
import { DEFAULT_APP_CONFIG } from '@shared/types/config';

const serverBin = 'C:\\Tools\\llama\\llama-server.exe';
const modelFile = 'C:\\AI-Models\\Hy-MT2-1.8B\\Hy-MT2-1.8B-Q4_K_M.gguf';
const hasLocalArtifacts = existsSync(serverBin) && existsSync(modelFile);

describe.skipIf(!hasLocalArtifacts)('Local LLM (Hy-MT2-1.8B + llama-server) integration', () => {
  const manager = new LocalLlmServerManager({
    initialConfig: {
      ...DEFAULT_APP_CONFIG.localLlm,
      port: 18499,
      serverBinaryPath: serverBin,
      modelPath: modelFile,
      gpuLayers: 99,
      contextSize: 2048,
      enableStreaming: true,
      promptCaching: true
    }
  });

  afterAll(async () => {
    await manager.stop();
  });

  it('starts llama-server, streams tokens, and hits KV prompt cache on consecutive game lines', async () => {
    await manager.start();
    expect(manager.isReady()).toBe(true);

    const translator = new LocalLlmTranslator(manager);

    const deltas1: string[] = [];
    const res1 = await translator.translateStream(
      {
        text: 'Watch out! The dragon is preparing a fire breath attack!',
        sourceLang: 'en',
        targetLang: 'vi'
      },
      (partial) => deltas1.push(partial)
    );

    const deltas2: string[] = [];
    const res2 = await translator.translateStream(
      {
        text: 'Press E to open the ancient chest.',
        sourceLang: 'en',
        targetLang: 'vi'
      },
      (partial) => deltas2.push(partial)
    );

    const state = manager.getState();
    console.log('[LocalLLM Benchmark]', {
      res1Text: res1.translatedText,
      res1Ms: res1.latencyMs,
      res1Chunks: deltas1.length,
      res1CacheTokens: res1.promptCachedTokens,
      res2Text: res2.translatedText,
      res2Ms: res2.latencyMs,
      res2Chunks: deltas2.length,
      res2CacheTokens: res2.promptCachedTokens,
      lastTtftMs: state.lastTtftMs
    });

    expect(res1.translatedText.length).toBeGreaterThan(0);
    expect(deltas1.length).toBeGreaterThan(1);
    expect(res2.translatedText.length).toBeGreaterThan(0);
    expect(deltas2.length).toBeGreaterThan(1);
    expect(res2.promptCachedTokens ?? 0).toBeGreaterThan(0);
  }, 60_000);
});
