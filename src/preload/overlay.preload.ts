import { contextBridge, ipcRenderer } from 'electron';
import type { IPC_CHANNELS } from '@shared/ipc/channels';
import type { OverlayBridgeApi } from '@shared/ipc/contracts';
import type { Rect } from '@shared/types/geometry';
import type {
  HistoryDockSide,
  OverlayRole,
  OverlayStatePayload,
  OverlayStreamChunk
} from '@shared/types/overlay';

const CH = {
  OVERLAY_STATE: 'overlay:state',
  OVERLAY_STREAM_CHUNK: 'overlay:stream-chunk',
  OVERLAY_GET_INITIAL_STATE: 'overlay:get-initial-state',
  OVERLAY_SAVE_BOUNDS: 'overlay:save-bounds',
  OVERLAY_SAVE_ZOOM: 'overlay:save-zoom',
  OVERLAY_SET_HISTORY_DOCK: 'overlay:set-history-dock',
  OVERLAY_SET_MOUSE_IGNORE: 'overlay:set-mouse-ignore',
  OVERLAY_CLEAR_HISTORY: 'overlay:clear-history'
} as const satisfies Partial<typeof IPC_CHANNELS>;

const api: OverlayBridgeApi = {
  getInitialState: () => ipcRenderer.invoke(CH.OVERLAY_GET_INITIAL_STATE),
  onStateChange: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: OverlayStatePayload): void => {
      listener(payload);
    };
    ipcRenderer.on(CH.OVERLAY_STATE, wrapped);
    return () => {
      ipcRenderer.removeListener(CH.OVERLAY_STATE, wrapped);
    };
  },
  onStreamChunk: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, chunk: OverlayStreamChunk): void => {
      listener(chunk);
    };
    ipcRenderer.on(CH.OVERLAY_STREAM_CHUNK, wrapped);
    return () => {
      ipcRenderer.removeListener(CH.OVERLAY_STREAM_CHUNK, wrapped);
    };
  },
  saveBounds: (role: OverlayRole, bounds: Rect) =>
    ipcRenderer.invoke(CH.OVERLAY_SAVE_BOUNDS, { role, bounds }),
  saveZoom: (role: OverlayRole, zoom: number) =>
    ipcRenderer.invoke(CH.OVERLAY_SAVE_ZOOM, { role, zoom }),
  setHistoryDockSide: (side: HistoryDockSide) =>
    ipcRenderer.invoke(CH.OVERLAY_SET_HISTORY_DOCK, side),
  setMouseIgnore: (ignore: boolean) => {
    ipcRenderer.send(CH.OVERLAY_SET_MOUSE_IGNORE, ignore);
  },
  clearHistory: () => ipcRenderer.invoke(CH.OVERLAY_CLEAR_HISTORY)
};

contextBridge.exposeInMainWorld('overlayApi', api);
