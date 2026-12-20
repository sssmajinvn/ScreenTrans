import type { RegionRect } from './geometry';
import type { OverlayStyleConfig } from './overlay';
import type {
  LocalLlmRuntimeState,
  ProviderHealth,
  ProviderId,
  RoutingMode
} from './translation';

export interface QuotaStats {
  monthKey: string;
  azureCharsUsed: number;
  azureMonthlyLimit: number;
  googleRequestsCount: number;
  azureRequestsCount: number;
  localRequestsCount: number;
  cacheHitsCount: number;
}

export interface ShortcutsConfig {
  selectRegion: string;
  toggleTranslation: string;
  captureOnce: string;
  toggleAppVisibility: string;
  toggleHistory: string;
  toggleOverlayLock: string;
}

export interface LocalLlmConfig {
  enabled: boolean;
  serverBinaryPath: string;
  modelPath: string;
  port: number;
  gpuLayers: number;
  contextSize: number;
  enableStreaming: boolean;
  promptCaching: boolean;
  /** Kept immutable across requests to guarantee 100% KV-cache prefix reuse */
  systemPrompt: string;
}

export interface AppConfig {
  roi: RegionRect | null;
  ocrLanguage: string;
  sourceLang: string;
  targetLang: string;
  routingMode: RoutingMode;
  autoWatchEnabled: boolean;
  autoWatchIntervalMs: number;
  stripOverlappingLinesOnAutoWatch: boolean;
  recentOverlapWindowSize: number;
  clearOverlayOnEmpty: boolean;
  persistCache: boolean;
  maxHistoryItems: number;
  azureRegion: string;
  localLlm: LocalLlmConfig;
  shortcuts: ShortcutsConfig;
  overlayStyle: OverlayStyleConfig;
}

export interface AppConfigUpdate {
  ocrLanguage?: string;
  sourceLang?: string;
  targetLang?: string;
  routingMode?: RoutingMode;
  autoWatchEnabled?: boolean;
  autoWatchIntervalMs?: number;
  stripOverlappingLinesOnAutoWatch?: boolean;
  recentOverlapWindowSize?: number;
  clearOverlayOnEmpty?: boolean;
  persistCache?: boolean;
  maxHistoryItems?: number;
  azureRegion?: string;
  localLlm?: Partial<LocalLlmConfig>;
  shortcuts?: Partial<ShortcutsConfig>;
  overlayStyle?: Partial<OverlayStyleConfig>;
}

export interface SettingsSnapshot {
  config: AppConfig;
  hasAzureKey: boolean;
  quota: QuotaStats;
  installedOcrLanguages: string[];
  providerHealth: ProviderHealth[];
  localLlmState: LocalLlmRuntimeState;
  failedShortcuts: string[];
}

export interface ProviderTestResult {
  provider: ProviderId;
  ok: boolean;
  latencyMs: number;
  sampleOutput?: string;
  error?: string;
}

export const AZURE_F0_MONTHLY_LIMIT = 2_000_000;

export const DEFAULT_LOCAL_GAME_SYSTEM_PROMPT =
  'You are a professional video game dialogue translator. Translate the user input naturally, concisely, and accurately into the requested target language. Output ONLY the translated text without explanations, notes, quotes, or extra commentary. Preserve character names, game UI terms, and inline formatting tokens.';

export const DEFAULT_APP_CONFIG: AppConfig = {
  roi: null,
  ocrLanguage: 'en-US',
  sourceLang: 'en',
  targetLang: 'vi',
  routingMode: 'round-robin',
  autoWatchEnabled: true,
  autoWatchIntervalMs: 700,
  stripOverlappingLinesOnAutoWatch: true,
  recentOverlapWindowSize: 12,
  clearOverlayOnEmpty: true,
  persistCache: true,
  maxHistoryItems: 60,
  azureRegion: 'eastasia',
  localLlm: {
    enabled: true,
    serverBinaryPath: 'C:\\Tools\\llama\\llama-server.exe',
    modelPath: 'C:\\AI-Models\\Hy-MT2-1.8B\\Hy-MT2-1.8B-Q4_K_M.gguf',
    port: 18421,
    gpuLayers: 99,
    contextSize: 2048,
    enableStreaming: true,
    promptCaching: true,
    systemPrompt: DEFAULT_LOCAL_GAME_SYSTEM_PROMPT
  },
  shortcuts: {
    selectRegion: 'Alt+R',
    toggleTranslation: 'Alt+T',
    captureOnce: 'Alt+Q',
    toggleAppVisibility: 'Alt+H',
    toggleHistory: 'Alt+U',
    toggleOverlayLock: 'Alt+L'
  },
  overlayStyle: {
    bounds: { x: 240, y: 740, width: 780, height: 145 },
    historyBounds: { x: 240, y: 495, width: 780, height: 245 },
    historyDockSide: 'top',
    translationZoom: 1,
    historyZoom: 1,
    fontSize: 18,
    textColor: '#FFFFFF',
    bgOpacity: 0.78
  }
};
