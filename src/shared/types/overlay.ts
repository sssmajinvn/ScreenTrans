import type { Rect } from './geometry';
import type { TranslationSourceTag } from './translation';

export type OverlayRole = 'translation' | 'history';
export type HistoryDockSide = 'top' | 'bottom' | 'left' | 'right';

export type OverlayStatus =
  | 'Idle'
  | 'Selecting'
  | 'Translating'
  | 'EmptyText'
  | 'Error';

export interface TranslationEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceTag: TranslationSourceTag;
  latencyMs: number;
  createdAt: number;
  isStreaming?: boolean;
}

export interface OverlayStreamChunk {
  runId: number;
  entryId: string;
  fullTextSoFar: string;
  latencyMs: number;
  done: boolean;
}

export interface OverlayStyleConfig {
  bounds: Rect;
  historyBounds: Rect;
  historyDockSide: HistoryDockSide;
  translationZoom: number;
  historyZoom: number;
  fontSize: number;
  textColor: string;
  bgOpacity: number;
}

export interface OverlayStatePayload {
  runId: number;
  status: OverlayStatus;
  isTranslationEnabled: boolean;
  isOverlayVisible: boolean;
  isHistoryVisible: boolean;
  isLocked: boolean;
  hasRegion: boolean;
  autoWatchEnabled: boolean;
  /** Separate current dialogue box; never duplicated inside historyEntries */
  currentEntry: TranslationEntry | null;
  /** Previous translated entries ordered oldest -> newest */
  historyEntries: TranslationEntry[];
  style: OverlayStyleConfig;
  errorMessage?: string;
  timestamp: number;
}
