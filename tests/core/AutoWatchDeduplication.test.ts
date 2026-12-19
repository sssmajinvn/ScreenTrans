import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TranslationCache } from '@core/cache/TranslationCache';
import { ConfigStore } from '@core/config/ConfigStore';
import { TextNormalizer } from '@core/ocr/TextNormalizer';
import { QuotaTracker } from '@core/translation/QuotaTracker';
import { TranslationRouter } from '@core/translation/TranslationRouter';
import { PipelineOrchestrator } from '@main/PipelineOrchestrator';
import { DEFAULT_APP_CONFIG } from '@shared/types/config';
import type { ITranslatorProvider } from '@shared/types/translation';

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: () => [],
    getPrimaryDisplay: () => ({ id: 1, scaleFactor: 1 })
  }
}));

describe('PipelineOrchestrator Auto-Watch old segment blocking', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createHarness(ocrSequence: string[], deduplicateHistoryOnAutoWatch = true) {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-autowatch-'));
    tempDirs.push(dir);

    const configStore = new ConfigStore(dir);
    await configStore.update({
      autoWatchEnabled: false,
      deduplicateHistoryOnAutoWatch,
      routingMode: 'google-only'
    });
    await configStore.setRoi({
      displayId: 1,
      scaleFactor: 1,
      dipBounds: { x: 0, y: 0, width: 200, height: 80 },
      pixelBounds: { x: 0, y: 0, width: 200, height: 80 }
    });

    let ocrIndex = 0;
    let translateCalls = 0;

    const googleProvider: ITranslatorProvider = {
      id: 'google',
      isConfigured: () => true,
      translate: async (req) => {
        translateCalls++;
        return { translatedText: `VI: ${req.text}`, latencyMs: 5 };
      }
    };
    const azureProvider: ITranslatorProvider = {
      id: 'azure',
      isConfigured: () => false,
      translate: async () => ({ translatedText: '', latencyMs: 0 })
    };

    const cache = new TranslationCache({ userDataDir: dir, persistToDisk: false });
    const quotaTracker = new QuotaTracker(dir);
    const router = new TranslationRouter({
      google: googleProvider,
      azure: azureProvider,
      cache,
      quota: quotaTracker
    });

    const orchestrator = new PipelineOrchestrator({
      configStore,
      secretStore: { hasAzureKey: () => false } as never,
      captureService: {
        captureRegion: async () => ({
          width: 10,
          height: 10,
          format: 'bgra' as const,
          buffer: Buffer.alloc(400)
        })
      } as never,
      imageDiff: {
        evaluate: () => ({ changed: true, changeRatio: 1, sampledPixels: 100 }),
        reset: () => undefined
      } as never,
      ocrClient: {
        getInstalledLanguages: async () => ['en-US'],
        recognize: async () => {
          const text = ocrSequence[Math.min(ocrIndex, ocrSequence.length - 1)] ?? '';
          ocrIndex++;
          return {
            blocks: text
              ? [{ text, bbox: { x: 0, y: 0, width: 50, height: 20 }, confidence: null }]
              : [],
            fullText: text,
            languageTag: 'en-US',
            durationMs: 5
          };
        }
      } as never,
      textNormalizer: new TextNormalizer(),
      router,
      quotaTracker,
      localLlmServer: {
        getState: () => ({ status: 'stopped', port: DEFAULT_APP_CONFIG.localLlm.port }),
        updateConfig: async () => undefined
      } as never,
      windowManager: {
        sendOverlayState: () => undefined,
        sendOverlayStreamChunk: () => undefined,
        sendSettingsSnapshot: () => undefined
      } as never
    });

    return {
      orchestrator,
      getTranslateCalls: () => translateCalls
    };
  }

  it('blocks re-displaying current or history segments after EmptyText flicker or scene revisit during Auto-Watch', async () => {
    const { orchestrator, getTranslateCalls } = await createHarness([
      'First dialogue line.',
      '',
      'First dialogue line.', // After EmptyText flicker -> must stay blocked
      'Second dialogue line.', // New dialogue -> pushes First to history
      'First dialogue line.' // Old line in history -> must stay blocked on Auto-Watch
    ]);

    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('First dialogue line.');
    expect(getTranslateCalls()).toBe(1);

    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().status).toBe('EmptyText');

    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('First dialogue line.');
    expect(orchestrator.getOverlayState().historyEntries).toHaveLength(0);
    expect(getTranslateCalls()).toBe(1);

    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('Second dialogue line.');
    expect(orchestrator.getOverlayState().historyEntries).toHaveLength(1);
    expect(getTranslateCalls()).toBe(2);

    // Returning to 'First dialogue line.' on Auto-Watch must NOT overwrite 'Second' or re-translate
    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('Second dialogue line.');
    expect(orchestrator.getOverlayState().historyEntries).toHaveLength(1);
    expect(getTranslateCalls()).toBe(2);

    // Explicit manual trigger (Alt+Q) still allows re-translating on demand
    await orchestrator.triggerCapture({ force: true, isAutoWatch: false });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('First dialogue line.');
  });
});
