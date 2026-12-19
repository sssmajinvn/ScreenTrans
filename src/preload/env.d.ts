import type {
  OverlayBridgeApi,
  SelectorBridgeApi,
  SettingsBridgeApi
} from '@shared/ipc/contracts';

declare global {
  interface Window {
    overlayApi: OverlayBridgeApi;
    selectorApi: SelectorBridgeApi;
    settingsApi: SettingsBridgeApi;
  }
}
