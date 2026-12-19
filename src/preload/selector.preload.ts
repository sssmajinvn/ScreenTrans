import { contextBridge, ipcRenderer } from 'electron';
import type { IPC_CHANNELS } from '@shared/ipc/channels';
import type { SelectorBridgeApi } from '@shared/ipc/contracts';
import type { SelectorCommitPayload, SelectorDisplayInit } from '@shared/types/geometry';

const CH = {
  SELECTOR_INIT_DISPLAY: 'selector:init-display',
  SELECTOR_COMMIT_REGION: 'selector:commit-region',
  SELECTOR_CANCEL: 'selector:cancel'
} as const satisfies Partial<typeof IPC_CHANNELS>;

const api: SelectorBridgeApi = {
  onInitDisplay: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, init: SelectorDisplayInit): void => {
      listener(init);
    };
    ipcRenderer.on(CH.SELECTOR_INIT_DISPLAY, wrapped);
    return () => {
      ipcRenderer.removeListener(CH.SELECTOR_INIT_DISPLAY, wrapped);
    };
  },
  commitRegion: (payload: SelectorCommitPayload) =>
    ipcRenderer.invoke(CH.SELECTOR_COMMIT_REGION, payload),
  cancel: () => ipcRenderer.invoke(CH.SELECTOR_CANCEL)
};

contextBridge.exposeInMainWorld('selectorApi', api);
