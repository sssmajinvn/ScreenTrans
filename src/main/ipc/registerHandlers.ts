import { ipcMain } from 'electron';
import type { TranslationCache } from '@core/cache/TranslationCache';
import type { AzureTranslator } from '@core/translation/AzureTranslator';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  AppConfigUpdateSchema,
  HistoryDockSideSchema,
  MouseIgnoreSchema,
  OverlaySaveBoundsSchema,
  OverlaySaveZoomSchema,
  ProviderIdSchema,
  SaveAzureKeySchema,
  SelectorCommitPayloadSchema
} from '@shared/schemas/ipc.schemas';
import type { PipelineOrchestrator } from '../PipelineOrchestrator';
import type { SecretStore } from '../SecretStore';
import type { WindowManager } from '../WindowManager';

export interface IpcHandlerDeps {
  orchestrator: PipelineOrchestrator;
  windowManager: WindowManager;
  secretStore: SecretStore;
  azureTranslator: AzureTranslator;
  cache: TranslationCache;
}

export function registerIpcHandlers(deps: IpcHandlerDeps): void {
  const { orchestrator, windowManager, secretStore, azureTranslator, cache } = deps;

  ipcMain.handle(IPC_CHANNELS.OVERLAY_GET_INITIAL_STATE, () => {
    return orchestrator.getOverlayState();
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_SAVE_BOUNDS, async (_event, rawPayload: unknown) => {
    const { role, bounds } = OverlaySaveBoundsSchema.parse(rawPayload);
    await orchestrator.saveOverlayBounds(role, bounds);
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_SAVE_ZOOM, async (_event, rawPayload: unknown) => {
    const { role, zoom } = OverlaySaveZoomSchema.parse(rawPayload);
    await orchestrator.saveOverlayZoom(role, zoom);
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_SET_HISTORY_DOCK, async (_event, rawSide: unknown) => {
    const side = HistoryDockSideSchema.parse(rawSide);
    await orchestrator.setHistoryDockSide(side);
  });

  ipcMain.on(IPC_CHANNELS.OVERLAY_SET_MOUSE_IGNORE, (event, rawIgnore: unknown) => {
    const parsed = MouseIgnoreSchema.safeParse(rawIgnore);
    if (!parsed.success) return;
    const state = orchestrator.getOverlayState();
    if (state.isLocked) {
      windowManager.setOverlayMouseIgnore(parsed.data, event.sender);
    }
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_CLEAR_HISTORY, () => {
    orchestrator.clearHistory();
  });

  ipcMain.handle(IPC_CHANNELS.SELECTOR_COMMIT_REGION, async (_event, rawPayload: unknown) => {
    const payload = SelectorCommitPayloadSchema.parse(rawPayload);
    await orchestrator.commitRegionSelection(payload);
  });

  ipcMain.handle(IPC_CHANNELS.SELECTOR_CANCEL, () => {
    orchestrator.cancelRegionSelection();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_SNAPSHOT, () => {
    return orchestrator.getSettingsSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE_CONFIG, async (_event, rawPatch: unknown) => {
    const patch = AppConfigUpdateSchema.parse(rawPatch);
    if (patch.persistCache !== undefined) {
      cache.setPersistEnabled(patch.persistCache);
    }
    if (patch.azureRegion !== undefined) {
      azureTranslator.updateCredentials({
        apiKey: secretStore.getAzureKey(),
        region: patch.azureRegion
      });
    }
    return orchestrator.updateConfig(patch);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SAVE_AZURE_KEY, async (_event, rawKey: unknown) => {
    const apiKey = SaveAzureKeySchema.parse(rawKey);
    await secretStore.setAzureKey(apiKey);
    const currentSnapshot = orchestrator.getSettingsSnapshot();
    azureTranslator.updateCredentials({
      apiKey: secretStore.getAzureKey(),
      region: currentSnapshot.config.azureRegion
    });
    const updatedSnapshot = orchestrator.getSettingsSnapshot();
    windowManager.sendSettingsSnapshot(updatedSnapshot);
    return updatedSnapshot;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_TEST_PROVIDER, async (_event, rawProvider: unknown) => {
    const provider = ProviderIdSchema.parse(rawProvider);
    return orchestrator.testProvider(provider);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_CLEAR_CACHE, async () => {
    await cache.clear();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SELECT_REGION, () => {
    orchestrator.startRegionSelection();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_TRIGGER_CAPTURE, async () => {
    await orchestrator.triggerCapture({ force: true });
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_LOCAL_LLM_START, async () => {
    return orchestrator.startLocalLlm();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_LOCAL_LLM_STOP, async () => {
    return orchestrator.stopLocalLlm();
  });
}
