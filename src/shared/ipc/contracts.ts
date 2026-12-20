import type {
  AppConfigUpdate,
  ProviderTestResult,
  SettingsSnapshot
} from '../types/config';
import type {
  Rect,
  SelectorCommitPayload,
  SelectorDisplayInit
} from '../types/geometry';
import type {
  HistoryDockSide,
  OverlayRole,
  OverlayStatePayload,
  OverlayStreamChunk
} from '../types/overlay';
import type { ProviderId } from '../types/translation';

export type UnsubscribeFn = () => void;

export interface OverlayBridgeApi {
  getInitialState(): Promise<OverlayStatePayload>;
  onStateChange(listener: (payload: OverlayStatePayload) => void): UnsubscribeFn;
  onStreamChunk(listener: (chunk: OverlayStreamChunk) => void): UnsubscribeFn;
  saveBounds(role: OverlayRole, bounds: Rect): Promise<void>;
  saveZoom(role: OverlayRole, zoom: number): Promise<void>;
  setHistoryDockSide(side: HistoryDockSide): Promise<void>;
  setMouseIgnore(ignore: boolean): void;
  clearHistory(): Promise<void>;
}

export interface SelectorBridgeApi {
  onInitDisplay(listener: (init: SelectorDisplayInit) => void): UnsubscribeFn;
  commitRegion(payload: SelectorCommitPayload): Promise<void>;
  cancel(): Promise<void>;
}

export interface SettingsBridgeApi {
  getSnapshot(): Promise<SettingsSnapshot>;
  onSnapshotChange(listener: (snapshot: SettingsSnapshot) => void): UnsubscribeFn;
  updateConfig(patch: AppConfigUpdate): Promise<SettingsSnapshot>;
  saveAzureKey(apiKey: string): Promise<SettingsSnapshot>;
  testProvider(provider: ProviderId): Promise<ProviderTestResult>;
  clearCache(): Promise<void>;
  openRegionSelector(): Promise<void>;
  triggerCapture(): Promise<void>;
  startLocalLlm(): Promise<SettingsSnapshot>;
  stopLocalLlm(): Promise<SettingsSnapshot>;
}
