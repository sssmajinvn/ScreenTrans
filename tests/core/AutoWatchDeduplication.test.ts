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

describe('PipelineOrchestrator Auto-Watch overlap stripping & revisit behavior', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createHarness(ocrFrames: string[][]) {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-autowatch-'));
    tempDirs.push(dir);

    const configStore = new ConfigStore(dir);
    await configStore.update({
      autoWatchEnabled: false,
      stripOverlappingLinesOnAutoWatch: true,
      recentOverlapWindowSize: 12,
      clearOverlayOnEmpty: true,
      routingMode: 'google-only'
    });
    await configStore.setRoi({
      displayId: 1,
      scaleFactor: 1,
      dipBounds: { x: 0, y: 0, width: 200, height: 80 },
      pixelBounds: { x: 0, y: 0, width: 200, height: 80 }
    });

    let frameIdx = 0;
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
          const lines = ocrFrames[Math.min(frameIdx, ocrFrames.length - 1)] ?? [];
          frameIdx++;
          return {
            blocks: lines.map((line, i) => ({
              text: line,
              bbox: { x: 0, y: i * 20, width: 100, height: 18 },
              confidence: null
            })),
            fullText: lines.join('\n'),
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

  it('strips overlapping lines in scrolling chat, clears on empty, and re-displays when jumping back to an earlier line', async () => {
    const { orchestrator, getTranslateCalls } = await createHarness([
      ['Line 1: Welcome!', 'Line 2: Enter the gate.'],
      ['Line 2: Enter the gate.', 'Line 3: Watch out!'], // Overlapping Line 2 must be stripped
      [], // Empty frame -> archives currentEntry & leaves box blank
      ['Line 4: Boss appeared!'], // New text
      ['Line 3: Watch out!'] // Jump back to earlier line -> allowed from cache!
    ]);

    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe(
      'Line 1: Welcome! Line 2: Enter the gate.'
    );
    expect(getTranslateCalls()).toBe(1);

    // Frame 2: only Line 3 is translated and displayed (no overlap with Line 2)
    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('Line 3: Watch out!');
    expect(orchestrator.getOverlayState().historyEntries).toHaveLength(1);
    expect(getTranslateCalls()).toBe(2);

    // Frame 3: Empty frame -> pushes Line 3 to history and clears currentEntry
    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().status).toBe('EmptyText');
    expect(orchestrator.getOverlayState().currentEntry).toBeNull();
    expect(orchestrator.getOverlayState().historyEntries).toHaveLength(2);

    // Frame 4: New line
    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('Line 4: Boss appeared!');
    expect(getTranslateCalls()).toBe(3);

    // Frame 5: Revisit Line 3 from Line 4 -> re-displays using Cache (no extra API call)
    await orchestrator.triggerCapture({ force: false, isAutoWatch: true });
    expect(orchestrator.getOverlayState().currentEntry?.sourceText).toBe('Line 3: Watch out!');
    expect(orchestrator.getOverlayState().currentEntry?.sourceTag).toBe('CACHE');
    expect(getTranslateCalls()).toBe(3);
  });
});
