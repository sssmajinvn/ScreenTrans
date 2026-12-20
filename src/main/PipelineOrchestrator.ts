import { randomUUID } from 'node:crypto';
import { screen } from 'electron';
import type { ImageDiffEngine } from '@core/capture/ImageDiffEngine';
import type { ScreenCaptureService } from '@core/capture/ScreenCaptureService';
import type { ConfigStore } from '@core/config/ConfigStore';
import type { PersistentOcrClient } from '@core/ocr/PersistentOcrClient';
import { SegmentDeduplicator } from '@core/ocr/SegmentDeduplicator';
import type { TextNormalizer } from '@core/ocr/TextNormalizer';
import type { LocalLlmServerManager } from '@core/translation/LocalLlmServerManager';
import type { QuotaTracker } from '@core/translation/QuotaTracker';
import type { TranslationRouter } from '@core/translation/TranslationRouter';
import type {
  AppConfig,
  AppConfigUpdate,
  ProviderTestResult,
  SettingsSnapshot
} from '@shared/types/config';
import type { Rect, RegionRect, SelectorCommitPayload } from '@shared/types/geometry';
import type {
  HistoryDockSide,
  OverlayRole,
  OverlayStatePayload,
  OverlayStatus,
  TranslationEntry
} from '@shared/types/overlay';
import type { ProviderId } from '@shared/types/translation';
import type { SecretStore } from './SecretStore';
import type { WindowManager } from './WindowManager';

export interface PipelineDeps {
  configStore: ConfigStore;
  secretStore: SecretStore;
  captureService: ScreenCaptureService;
  imageDiff: ImageDiffEngine;
  ocrClient: PersistentOcrClient;
  textNormalizer: TextNormalizer;
  router: TranslationRouter;
  quotaTracker: QuotaTracker;
  localLlmServer: LocalLlmServerManager;
  windowManager: WindowManager;
  onConfigShortcutsChanged?: (config: AppConfig) => string[];
  onStateSummaryChanged?: () => void;
}

/**
 * Central coordinator for Capture -> ImageDiff -> Persistent OCR -> Overlap Stripping ->
 * TranslationRouter (with token streaming) -> Overlay IPC.
 */
export class PipelineOrchestrator {
  private readonly deps: PipelineDeps;
  private readonly segmentDeduplicator: SegmentDeduplicator;

  private runId = 0;
  private status: OverlayStatus = 'Idle';
  private isTranslationEnabled = true;
  private isOverlayVisible = true;
  private isHistoryVisible = false;
  private isLocked = true;

  private currentEntry: TranslationEntry | null = null;
  private historyEntries: TranslationEntry[] = [];
  private activeStreamFullOcrText: string | null = null;
  private errorMessage: string | undefined = undefined;

  private activeTranslationAbort: AbortController | null = null;
  private isProcessingCapture = false;
  private autoWatchTimer: NodeJS.Timeout | null = null;
  private cachedLanguages: string[] = [];
  private failedShortcuts: string[] = [];

  constructor(deps: PipelineDeps) {
    this.deps = deps;
    this.segmentDeduplicator = new SegmentDeduplicator(deps.textNormalizer);
  }

  setFailedShortcuts(failed: string[]): void {
    this.failedShortcuts = [...failed];
  }

  async init(): Promise<void> {
    try {
      this.cachedLanguages = await this.deps.ocrClient.getInstalledLanguages();
    } catch (err) {
      console.warn('[PipelineOrchestrator] OCR language probe failed on startup:', err);
      this.cachedLanguages = [];
    }

    const cfg = this.deps.configStore.get();
    if (
      cfg.localLlm.enabled &&
      (cfg.routingMode === 'local-only' || cfg.routingMode === 'local-with-cloud-fallback') &&
      this.deps.localLlmServer.isConfigured()
    ) {
      void this.deps.localLlmServer.start().catch((err) => {
        console.warn('[PipelineOrchestrator] Local LLM warm start failed:', err);
      });
    }

    this.scheduleNextAutoWatch();
    this.emitOverlayState();
  }

  getOverlayState(): OverlayStatePayload {
    const config = this.deps.configStore.get();
    return {
      runId: this.runId,
      status: this.status,
      isTranslationEnabled: this.isTranslationEnabled,
      isOverlayVisible: this.isOverlayVisible,
      isHistoryVisible: this.isHistoryVisible,
      isLocked: this.isLocked,
      hasRegion: config.roi !== null,
      autoWatchEnabled: config.autoWatchEnabled,
      currentEntry: this.currentEntry,
      historyEntries: [...this.historyEntries],
      style: { ...config.overlayStyle },
      errorMessage: this.errorMessage,
      timestamp: Date.now()
    };
  }

  getSettingsSnapshot(): SettingsSnapshot {
    return {
      config: this.deps.configStore.get(),
      hasAzureKey: this.deps.secretStore.hasAzureKey(),
      quota: this.deps.quotaTracker.getStats(),
      installedOcrLanguages: [...this.cachedLanguages],
      providerHealth: this.deps.router.getHealth(),
      localLlmState: this.deps.localLlmServer.getState(),
      failedShortcuts: [...this.failedShortcuts]
    };
  }

  emitSettingsSnapshot(): void {
    this.deps.windowManager.sendSettingsSnapshot(this.getSettingsSnapshot());
  }

  startRegionSelection(): void {
    this.abortInFlightTranslation();
    this.status = 'Selecting';
    this.errorMessage = undefined;
    this.emitOverlayState();
    this.deps.windowManager.openRegionSelectors(this.deps.configStore.get().roi);
  }

  async commitRegionSelection(payload: SelectorCommitPayload): Promise<void> {
    const displays = screen.getAllDisplays();
    const display =
      displays.find((d) => d.id === payload.displayId) ?? screen.getPrimaryDisplay();

    const scale = display.scaleFactor;
    const roi: RegionRect = {
      displayId: display.id,
      scaleFactor: scale,
      dipBounds: {
        x: Math.round(payload.dipBounds.x),
        y: Math.round(payload.dipBounds.y),
        width: Math.round(payload.dipBounds.width),
        height: Math.round(payload.dipBounds.height)
      },
      pixelBounds: {
        x: Math.round(payload.dipBounds.x * scale),
        y: Math.round(payload.dipBounds.y * scale),
        width: Math.round(payload.dipBounds.width * scale),
        height: Math.round(payload.dipBounds.height * scale)
      }
    };

    await this.deps.configStore.setRoi(roi);
    this.deps.windowManager.closeRegionSelectors();
    this.deps.imageDiff.reset();
    this.segmentDeduplicator.clear();
    this.status = 'Idle';
    this.errorMessage = undefined;
    this.emitOverlayState();
    this.emitSettingsSnapshot();

    if (this.isTranslationEnabled) {
      void this.triggerCapture({ force: true });
    }
  }

  cancelRegionSelection(): void {
    this.deps.windowManager.closeRegionSelectors();
    if (this.status === 'Selecting') {
      this.status = 'Idle';
      this.emitOverlayState();
    }
  }

  toggleTranslationEnabled(): void {
    this.isTranslationEnabled = !this.isTranslationEnabled;
    if (!this.isTranslationEnabled) {
      this.abortInFlightTranslation();
      this.clearAutoWatchTimer();
      if (this.status === 'Translating') {
        this.status = 'Idle';
      }
    } else {
      this.deps.imageDiff.reset();
      this.scheduleNextAutoWatch();
      if (this.deps.configStore.get().roi) {
        void this.triggerCapture({ force: true });
      }
    }
    this.emitOverlayState();
    this.deps.onStateSummaryChanged?.();
  }

  toggleOverlayVisibility(): void {
    this.isOverlayVisible = !this.isOverlayVisible;
    this.deps.windowManager.setOverlayVisible(this.isOverlayVisible, this.isHistoryVisible);
    this.emitOverlayState();
    this.deps.onStateSummaryChanged?.();
  }

  toggleHistoryVisibility(): void {
    this.isHistoryVisible = !this.isHistoryVisible;
    this.deps.windowManager.setHistoryVisible(this.isOverlayVisible && this.isHistoryVisible);
    if (!this.isHistoryVisible && this.isLocked) {
      this.deps.windowManager.setOverlayMouseIgnore(true);
    }
    this.emitOverlayState();
    this.deps.onStateSummaryChanged?.();
  }

  toggleOverlayLock(): void {
    this.isLocked = !this.isLocked;
    this.deps.windowManager.setOverlayLocked(this.isLocked);
    if (!this.isOverlayVisible) {
      this.isOverlayVisible = true;
      this.deps.windowManager.setOverlayVisible(true, this.isHistoryVisible);
    }
    this.emitOverlayState();
    this.deps.onStateSummaryChanged?.();
  }

  clearHistory(): void {
    this.historyEntries = [];
    this.segmentDeduplicator.clear();
    this.emitOverlayState();
  }

  async saveOverlayBounds(role: OverlayRole, bounds: Rect): Promise<void> {
    const currentStyle = this.deps.configStore.get().overlayStyle;
    if (role === 'translation') {
      const clampedTranslation = this.deps.windowManager.setOverlayBounds(bounds, 'translation');
      const dockedHistory = this.deps.windowManager.syncDockedHistoryBounds(
        clampedTranslation,
        currentStyle.historyBounds,
        currentStyle.historyDockSide
      );
      await this.deps.configStore.update({
        overlayStyle: {
          bounds: clampedTranslation,
          historyBounds: dockedHistory
        }
      });
    } else {
      const dockedHistory = this.deps.windowManager.syncDockedHistoryBounds(
        currentStyle.bounds,
        { width: bounds.width, height: bounds.height },
        currentStyle.historyDockSide
      );
      await this.deps.configStore.update({
        overlayStyle: { historyBounds: dockedHistory }
      });
    }
    this.emitOverlayState();
    this.emitSettingsSnapshot();
  }

  async setHistoryDockSide(side: HistoryDockSide): Promise<void> {
    const currentStyle = this.deps.configStore.get().overlayStyle;
    const dockedHistory = this.deps.windowManager.syncDockedHistoryBounds(
      currentStyle.bounds,
      currentStyle.historyBounds,
      side
    );
    await this.deps.configStore.update({
      overlayStyle: {
        historyDockSide: side,
        historyBounds: dockedHistory
      }
    });
    this.emitOverlayState();
    this.emitSettingsSnapshot();
  }

  async saveOverlayZoom(role: OverlayRole, zoom: number): Promise<void> {
    const rounded = Math.round(Math.max(0.6, Math.min(2.0, zoom)) * 100) / 100;
    await this.deps.configStore.update({
      overlayStyle:
        role === 'history' ? { historyZoom: rounded } : { translationZoom: rounded }
    });
    this.emitOverlayState();
    this.emitSettingsSnapshot();
  }

  async updateConfig(patch: AppConfigUpdate): Promise<SettingsSnapshot> {
    const prev = this.deps.configStore.get();
    let updated = await this.deps.configStore.update(patch);

    if (
      patch.overlayStyle?.bounds ||
      patch.overlayStyle?.historyBounds ||
      patch.overlayStyle?.historyDockSide
    ) {
      const clampedTranslation = this.deps.windowManager.setOverlayBounds(
        updated.overlayStyle.bounds,
        'translation'
      );
      const dockedHistory = this.deps.windowManager.syncDockedHistoryBounds(
        clampedTranslation,
        updated.overlayStyle.historyBounds,
        updated.overlayStyle.historyDockSide
      );
      updated = await this.deps.configStore.update({
        overlayStyle: {
          bounds: clampedTranslation,
          historyBounds: dockedHistory
        }
      });
    }
    if (patch.shortcuts && this.deps.onConfigShortcutsChanged) {
      this.failedShortcuts = this.deps.onConfigShortcutsChanged(updated);
    }
    if (patch.localLlm) {
      await this.deps.localLlmServer.updateConfig(updated.localLlm);
    }
    if (
      patch.maxHistoryItems !== undefined &&
      this.historyEntries.length > updated.maxHistoryItems
    ) {
      this.historyEntries = this.historyEntries.slice(-updated.maxHistoryItems);
    }
    if (
      patch.autoWatchEnabled !== undefined ||
      patch.autoWatchIntervalMs !== undefined
    ) {
      this.scheduleNextAutoWatch();
    }
    if (
      prev.sourceLang !== updated.sourceLang ||
      prev.targetLang !== updated.targetLang ||
      prev.ocrLanguage !== updated.ocrLanguage
    ) {
      this.deps.imageDiff.reset();
      this.segmentDeduplicator.clear();
    }

    this.emitOverlayState();
    const snapshot = this.getSettingsSnapshot();
    this.deps.windowManager.sendSettingsSnapshot(snapshot);
    this.deps.onStateSummaryChanged?.();
    return snapshot;
  }

  async startLocalLlm(): Promise<SettingsSnapshot> {
    await this.deps.localLlmServer.start();
    const snapshot = this.getSettingsSnapshot();
    this.deps.windowManager.sendSettingsSnapshot(snapshot);
    return snapshot;
  }

  async stopLocalLlm(): Promise<SettingsSnapshot> {
    await this.deps.localLlmServer.stop();
    const snapshot = this.getSettingsSnapshot();
    this.deps.windowManager.sendSettingsSnapshot(snapshot);
    return snapshot;
  }

  async testProvider(provider: ProviderId): Promise<ProviderTestResult> {
    const start = performance.now();
    const cfg = this.deps.configStore.get();
    const controller = new AbortController();
    const mode =
      provider === 'google'
        ? 'google-only'
        : provider === 'azure'
          ? 'azure-only'
          : 'local-only';
    try {
      const result = await this.deps.router.translate(
        {
          text: 'Hello, hero! Ready for battle?',
          sourceLang: 'en',
          targetLang: cfg.targetLang || 'vi',
          signal: controller.signal
        },
        mode
      );
      this.emitSettingsSnapshot();
      return {
        provider,
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        sampleOutput: result.translatedText
      };
    } catch (err) {
      this.emitSettingsSnapshot();
      return {
        provider,
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async triggerCapture(options: { force?: boolean; isAutoWatch?: boolean } = {}): Promise<void> {
    const force = options.force ?? true;
    const isAutoWatch = options.isAutoWatch ?? false;
    const config = this.deps.configStore.get();

    if (!this.isTranslationEnabled && isAutoWatch) {
      return;
    }
    if (!this.isTranslationEnabled && !force) {
      return;
    }
    if (!config.roi) {
      if (!isAutoWatch) {
        this.status = 'Error';
        this.errorMessage =
          'Chưa chọn vùng dịch. Nhấn ' + config.shortcuts.selectRegion + ' để chọn vùng.';
        this.emitOverlayState();
      }
      return;
    }
    if (this.status === 'Selecting') {
      return;
    }
    if (this.isProcessingCapture) {
      return;
    }

    const pipelineStart = performance.now();
    this.isProcessingCapture = true;

    let ocrLines: string[] = [];
    let fullOcrText = '';
    let textToTranslate = '';

    try {
      const frame = await this.deps.captureService.captureRegion(config.roi);
      const diff = this.deps.imageDiff.evaluate(frame);
      if (!force && !diff.changed) {
        return;
      }

      const ocrResult = await this.deps.ocrClient.recognize(frame, config.ocrLanguage);
      ocrLines = this.deps.textNormalizer.extractLines(ocrResult.blocks, ocrResult.fullText);
      fullOcrText = this.deps.textNormalizer.joinLines(ocrLines);

      if (!fullOcrText || ocrLines.length === 0) {
        this.segmentDeduplicator.onEmptyFrame();
        if (config.clearOverlayOnEmpty && this.currentEntry !== null && !this.currentEntry.isStreaming) {
          this.archiveCurrentEntryToHistory(config.maxHistoryItems);
          this.currentEntry = null;
        }
        if (!isAutoWatch || this.status !== 'EmptyText' || config.clearOverlayOnEmpty) {
          this.status = 'EmptyText';
          this.errorMessage = undefined;
          this.emitOverlayState();
        }
        return;
      }

      // If Auto-Watch sees the same frame currently being streamed, do NOT abort the active stream
      if (
        !force &&
        this.activeStreamFullOcrText !== null &&
        this.deps.textNormalizer.isNearDuplicate(fullOcrText, this.activeStreamFullOcrText)
      ) {
        return;
      }

      if (!force) {
        const decision = this.segmentDeduplicator.evaluateAutoWatch(
          ocrLines,
          this.currentEntry?.sourceText ?? null,
          {
            stripOverlappingLines: config.stripOverlappingLinesOnAutoWatch,
            recentOverlapWindowSize: config.recentOverlapWindowSize
          }
        );

        if (decision.action === 'skip') {
          if (this.status !== 'Idle') {
            this.status = 'Idle';
            this.errorMessage = undefined;
            this.emitOverlayState();
          }
          return;
        }

        if (decision.action === 'clear') {
          this.segmentDeduplicator.onEmptyFrame();
          if (config.clearOverlayOnEmpty && this.currentEntry !== null && !this.currentEntry.isStreaming) {
            this.archiveCurrentEntryToHistory(config.maxHistoryItems);
            this.currentEntry = null;
          }
          this.status = 'Idle';
          this.errorMessage = undefined;
          this.emitOverlayState();
          return;
        }

        textToTranslate = decision.textToTranslate;
      } else {
        textToTranslate = fullOcrText;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[PipelineOrchestrator] Capture/OCR error:', err);
      this.status = 'Error';
      this.errorMessage = message;
      this.emitOverlayState();
      return;
    } finally {
      this.isProcessingCapture = false;
    }

    // Genuine new dialogue (or manual force): cancel any older in-flight translation/stream
    this.abortInFlightTranslation();
    const controller = new AbortController();
    this.activeTranslationAbort = controller;
    const currentRunId = ++this.runId;
    this.activeStreamFullOcrText = fullOcrText;

    const isSameAsCurrent =
      this.currentEntry !== null &&
      this.deps.textNormalizer.areEquivalent(textToTranslate, this.currentEntry.sourceText);

    if (!isSameAsCurrent && this.currentEntry !== null && !this.currentEntry.isStreaming) {
      this.archiveCurrentEntryToHistory(config.maxHistoryItems);
    }

    const streamingEntryId = randomUUID();
    const usesStreamingProvider =
      config.localLlm.enableStreaming &&
      (config.routingMode === 'local-only' ||
        config.routingMode === 'local-with-cloud-fallback');

    if (usesStreamingProvider) {
      this.currentEntry = {
        id: streamingEntryId,
        sourceText: textToTranslate,
        translatedText: '',
        sourceTag: 'LOCAL',
        latencyMs: 0,
        createdAt: Date.now(),
        isStreaming: true
      };
    }

    this.status = 'Translating';
    this.errorMessage = undefined;
    this.emitOverlayState();

    let lastChunkEmitMs = 0;
    let pendingFlushTimer: NodeJS.Timeout | null = null;
    let latestPartial = '';

    const emitChunkNow = (): void => {
      if (controller.signal.aborted || currentRunId !== this.runId) return;
      if (this.currentEntry && this.currentEntry.id === streamingEntryId) {
        this.currentEntry = {
          ...this.currentEntry,
          translatedText: latestPartial
        };
      }
      this.deps.windowManager.sendOverlayStreamChunk({
        runId: currentRunId,
        entryId: streamingEntryId,
        fullTextSoFar: latestPartial,
        latencyMs: Math.round(performance.now() - pipelineStart),
        done: false
      });
    };

    try {
      const translation = await this.deps.router.translate(
        {
          text: textToTranslate,
          sourceLang: config.sourceLang,
          targetLang: config.targetLang,
          signal: controller.signal
        },
        config.routingMode,
        (partialText, providerTag) => {
          if (controller.signal.aborted || currentRunId !== this.runId) return;
          if (this.currentEntry && this.currentEntry.id === streamingEntryId) {
            this.currentEntry.sourceTag = providerTag;
          }
          latestPartial = partialText;
          const now = performance.now();
          if (now - lastChunkEmitMs >= 30) {
            lastChunkEmitMs = now;
            if (pendingFlushTimer) {
              clearTimeout(pendingFlushTimer);
              pendingFlushTimer = null;
            }
            emitChunkNow();
          } else if (!pendingFlushTimer) {
            pendingFlushTimer = setTimeout(() => {
              pendingFlushTimer = null;
              lastChunkEmitMs = performance.now();
              emitChunkNow();
            }, 30);
          }
        }
      );

      if (pendingFlushTimer) {
        clearTimeout(pendingFlushTimer);
        pendingFlushTimer = null;
      }

      if (controller.signal.aborted || currentRunId !== this.runId) return;

      const totalLatencyMs = Math.round(performance.now() - pipelineStart);
      this.segmentDeduplicator.recordDisplayed(
        ocrLines,
        fullOcrText,
        config.recentOverlapWindowSize
      );

      this.currentEntry = {
        id: streamingEntryId,
        sourceText: textToTranslate,
        translatedText: translation.translatedText,
        sourceTag: translation.provider,
        latencyMs: totalLatencyMs,
        createdAt: Date.now(),
        isStreaming: false
      };

      this.status = 'Idle';
      this.errorMessage = undefined;
      this.emitOverlayState();
      this.emitSettingsSnapshot();
    } catch (err) {
      if (pendingFlushTimer) {
        clearTimeout(pendingFlushTimer);
      }
      if (controller.signal.aborted || currentRunId !== this.runId) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error('[PipelineOrchestrator] Translation error:', err);
      if (this.currentEntry?.id === streamingEntryId && this.currentEntry.isStreaming) {
        this.currentEntry = null;
      }
      this.status = 'Error';
      this.errorMessage = message;
      this.emitOverlayState();
      this.emitSettingsSnapshot();
    } finally {
      if (this.activeTranslationAbort === controller) {
        this.activeTranslationAbort = null;
        this.activeStreamFullOcrText = null;
      }
    }
  }

  dispose(): void {
    this.clearAutoWatchTimer();
    this.abortInFlightTranslation();
  }

  private archiveCurrentEntryToHistory(maxHistoryItems: number): void {
    if (!this.currentEntry || this.currentEntry.isStreaming) return;
    const lastHistory = this.historyEntries[this.historyEntries.length - 1];
    if (
      lastHistory &&
      this.deps.textNormalizer.areEquivalent(lastHistory.sourceText, this.currentEntry.sourceText)
    ) {
      return;
    }
    this.historyEntries.push(this.currentEntry);
    if (this.historyEntries.length > maxHistoryItems) {
      this.historyEntries = this.historyEntries.slice(-maxHistoryItems);
    }
  }

  private abortInFlightTranslation(): void {
    if (this.activeTranslationAbort) {
      this.activeTranslationAbort.abort();
      this.activeTranslationAbort = null;
    }
    this.activeStreamSourceTextReset();
  }

  private activeStreamSourceTextReset(): void {
    this.activeStreamFullOcrText = null;
  }

  private scheduleNextAutoWatch(): void {
    this.clearAutoWatchTimer();
    const config = this.deps.configStore.get();
    if (!config.autoWatchEnabled || !this.isTranslationEnabled) {
      return;
    }

    this.autoWatchTimer = setTimeout(() => {
      void this.triggerCapture({ force: false, isAutoWatch: true }).finally(() => {
        this.scheduleNextAutoWatch();
      });
    }, config.autoWatchIntervalMs);
  }

  private clearAutoWatchTimer(): void {
    if (this.autoWatchTimer) {
      clearTimeout(this.autoWatchTimer);
      this.autoWatchTimer = null;
    }
  }

  private emitOverlayState(): void {
    this.deps.windowManager.sendOverlayState(this.getOverlayState());
  }
}
