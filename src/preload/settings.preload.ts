import { contextBridge, ipcRenderer } from 'electron';
import type { IPC_CHANNELS } from '@shared/ipc/channels';
import type { SettingsBridgeApi } from '@shared/ipc/contracts';
import type { AppConfigUpdate, SettingsSnapshot } from '@shared/types/config';
import type { ProviderId } from '@shared/types/translation';

const CH = {
  SETTINGS_GET_SNAPSHOT: 'settings:get-snapshot',
  SETTINGS_SNAPSHOT_CHANGED: 'settings:snapshot-changed',
  SETTINGS_UPDATE_CONFIG: 'settings:update-config',
  SETTINGS_SAVE_AZURE_KEY: 'settings:save-azure-key',
  SETTINGS_TEST_PROVIDER: 'settings:test-provider',
  SETTINGS_CLEAR_CACHE: 'settings:clear-cache',
  SETTINGS_SELECT_REGION: 'settings:select-region',
  SETTINGS_TRIGGER_CAPTURE: 'settings:trigger-capture',
  SETTINGS_LOCAL_LLM_START: 'settings:local-llm-start',
  SETTINGS_LOCAL_LLM_STOP: 'settings:local-llm-stop'
} as const satisfies Partial<typeof IPC_CHANNELS>;

const api: SettingsBridgeApi = {
  getSnapshot: () => ipcRenderer.invoke(CH.SETTINGS_GET_SNAPSHOT),
  onSnapshotChange: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: SettingsSnapshot): void => {
      listener(snapshot);
    };
    ipcRenderer.on(CH.SETTINGS_SNAPSHOT_CHANGED, wrapped);
    return () => {
      ipcRenderer.removeListener(CH.SETTINGS_SNAPSHOT_CHANGED, wrapped);
    };
  },
  updateConfig: (patch: AppConfigUpdate) =>
    ipcRenderer.invoke(CH.SETTINGS_UPDATE_CONFIG, patch),
  saveAzureKey: (apiKey: string) =>
    ipcRenderer.invoke(CH.SETTINGS_SAVE_AZURE_KEY, apiKey),
  testProvider: (provider: ProviderId) =>
    ipcRenderer.invoke(CH.SETTINGS_TEST_PROVIDER, provider),
  clearCache: () => ipcRenderer.invoke(CH.SETTINGS_CLEAR_CACHE),
  openRegionSelector: () => ipcRenderer.invoke(CH.SETTINGS_SELECT_REGION),
  triggerCapture: () => ipcRenderer.invoke(CH.SETTINGS_TRIGGER_CAPTURE),
  startLocalLlm: () => ipcRenderer.invoke(CH.SETTINGS_LOCAL_LLM_START),
  stopLocalLlm: () => ipcRenderer.invoke(CH.SETTINGS_LOCAL_LLM_STOP)
};

contextBridge.exposeInMainWorld('settingsApi', api);
