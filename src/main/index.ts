import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TranslationCache } from '@core/cache/TranslationCache';
import { ImageDiffEngine } from '@core/capture/ImageDiffEngine';
import { ScreenCaptureService } from '@core/capture/ScreenCaptureService';
import { ConfigStore } from '@core/config/ConfigStore';
import { PersistentOcrClient } from '@core/ocr/PersistentOcrClient';
import { TextNormalizer } from '@core/ocr/TextNormalizer';
import { AzureTranslator } from '@core/translation/AzureTranslator';
import { GoogleTranslator } from '@core/translation/GoogleTranslator';
import { LocalLlmServerManager } from '@core/translation/LocalLlmServerManager';
import { LocalLlmTranslator } from '@core/translation/LocalLlmTranslator';
import { QuotaTracker } from '@core/translation/QuotaTracker';
import { TranslationRouter } from '@core/translation/TranslationRouter';
import { PipelineOrchestrator } from './PipelineOrchestrator';
import { SecretStore } from './SecretStore';
import { ShortcutManager } from './ShortcutManager';
import { TrayManager } from './TrayManager';
import { WindowManager } from './WindowManager';
import { registerIpcHandlers } from './ipc/registerHandlers';

function resolveOcrWorkerPath(): string {
  const candidates = [
    join(process.resourcesPath, 'bin', 'OcrWorker.exe'),
    join(app.getAppPath(), 'resources', 'bin', 'OcrWorker.exe'),
    join(process.cwd(), 'resources', 'bin', 'OcrWorker.exe')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[1] ?? candidates[0]!;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let cleanupFn: (() => Promise<void>) | null = null;

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const configStore = new ConfigStore(userDataDir);
  const secretStore = new SecretStore(userDataDir);
  const quotaTracker = new QuotaTracker(userDataDir);

  const [config] = await Promise.all([
    configStore.load(),
    secretStore.load(),
    quotaTracker.load()
  ]);

  const cache = new TranslationCache({
    userDataDir,
    persistToDisk: config.persistCache
  });
  await cache.load();

  const ocrClient = new PersistentOcrClient({
    workerPath: resolveOcrWorkerPath()
  });

  const windowManager = new WindowManager();

  let orchestratorRef: PipelineOrchestrator | null = null;
  const localLlmServer = new LocalLlmServerManager({
    initialConfig: config.localLlm,
    onStateChange: () => {
      orchestratorRef?.emitSettingsSnapshot();
    }
  });

  const googleTranslator = new GoogleTranslator();
  const azureTranslator = new AzureTranslator({
    apiKey: secretStore.getAzureKey(),
    region: config.azureRegion
  });
  const localLlmTranslator = new LocalLlmTranslator(localLlmServer);

  const router = new TranslationRouter({
    google: googleTranslator,
    azure: azureTranslator,
    localLlm: localLlmTranslator,
    cache,
    quota: quotaTracker
  });

  let trayManager: TrayManager | null = null;
  let shortcutManager: ShortcutManager | null = null;

  const orchestrator = new PipelineOrchestrator({
    configStore,
    secretStore,
    captureService: new ScreenCaptureService(),
    imageDiff: new ImageDiffEngine(),
    ocrClient,
    textNormalizer: new TextNormalizer(),
    router,
    quotaTracker,
    localLlmServer,
    windowManager,
    onConfigShortcutsChanged: (updatedConfig) => {
      return shortcutManager ? shortcutManager.registerAll(updatedConfig.shortcuts) : [];
    },
    onStateSummaryChanged: () => {
      trayManager?.refreshMenu();
    }
  });
  orchestratorRef = orchestrator;

  trayManager = new TrayManager({
    onCaptureOnce: () => {
      void orchestrator.triggerCapture({ force: true });
    },
    onSelectRegion: () => {
      orchestrator.startRegionSelection();
    },
    onToggleTranslation: () => {
      orchestrator.toggleTranslationEnabled();
    },
    onToggleOverlayVisibility: () => {
      orchestrator.toggleOverlayVisibility();
    },
    onToggleHistory: () => {
      orchestrator.toggleHistoryVisibility();
    },
    onToggleOverlayLock: () => {
      orchestrator.toggleOverlayLock();
    },
    onOpenSettings: () => {
      windowManager.openSettingsWindow();
    },
    onQuit: () => {
      windowManager.closeAll();
      app.quit();
    },
    getStatusFlags: () => {
      const state = orchestrator.getOverlayState();
      return {
        isTranslationEnabled: state.isTranslationEnabled,
        isOverlayVisible: state.isOverlayVisible,
        isHistoryVisible: state.isHistoryVisible,
        isLocked: state.isLocked
      };
    }
  });

  shortcutManager = new ShortcutManager({
    onSelectRegion: () => orchestrator.startRegionSelection(),
    onToggleTranslation: () => orchestrator.toggleTranslationEnabled(),
    onCaptureOnce: () => {
      void orchestrator.triggerCapture({ force: true });
    },
    onToggleAppVisibility: () => orchestrator.toggleOverlayVisibility(),
    onToggleHistory: () => orchestrator.toggleHistoryVisibility(),
    onToggleOverlayLock: () => orchestrator.toggleOverlayLock()
  });

  registerIpcHandlers({
    orchestrator,
    windowManager,
    secretStore,
    azureTranslator,
    cache
  });

  const overlayWin = windowManager.createOverlayWindow(
    config.overlayStyle.bounds,
    config.overlayStyle.historyBounds,
    config.overlayStyle.historyDockSide
  );
  trayManager.init();
  const failedShortcuts = shortcutManager.registerAll(config.shortcuts);
  orchestrator.setFailedShortcuts(failedShortcuts);
  if (failedShortcuts.length > 0) {
    console.warn('[Main] Some global shortcuts failed to register:', failedShortcuts);
  }

  await orchestrator.init();

  if (process.env['GAMELENS_SMOKE_TEST'] === '1') {
    const historyWin = windowManager.getHistoryWindow();
    const settingsWin = windowManager.openSettingsWindow();
    const waitReady = (win: Electron.BrowserWindow): Promise<void> =>
      new Promise((resolve) => {
        if (!win.webContents.isLoading()) resolve();
        else win.webContents.once('did-finish-load', () => resolve());
      });

    await Promise.all([
      waitReady(overlayWin),
      ...(historyWin ? [waitReady(historyWin)] : []),
      waitReady(settingsWin)
    ]);
    const overlayBridgeType = await overlayWin.webContents.executeJavaScript('typeof window.overlayApi');
    const historyBridgeType = historyWin
      ? await historyWin.webContents.executeJavaScript('typeof window.overlayApi')
      : 'missing';
    const settingsBridgeType = await settingsWin.webContents.executeJavaScript('typeof window.settingsApi');
    const snapshot = orchestrator.getSettingsSnapshot();
    console.log(
      JSON.stringify({
        smoke: true,
        overlayBridgeType,
        historyBridgeType,
        settingsBridgeType,
        installedOcrLanguages: snapshot.installedOcrLanguages
      })
    );
    windowManager.closeAll();
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    windowManager.openSettingsWindow();
  });

  cleanupFn = async () => {
    shortcutManager?.unregisterAll();
    orchestrator.dispose();
    trayManager?.dispose();
    await Promise.allSettled([
      localLlmServer.stop(),
      ocrClient.dispose(),
      cache.flush(),
      quotaTracker.flush()
    ]);
  };
}

app.whenReady().then(() => {
  void bootstrap().catch((err) => {
    console.error('[Main] Fatal bootstrap error:', err);
    app.quit();
  });
});

app.on('window-all-closed', () => {
  // Keep running in tray on Windows unless explicitly quit
});

app.on('will-quit', (event) => {
  if (cleanupFn) {
    const fn = cleanupFn;
    cleanupFn = null;
    event.preventDefault();
    void fn().finally(() => {
      app.exit(0);
    });
  }
});
