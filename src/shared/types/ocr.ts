import type { Rect } from './geometry';

export interface OcrBlock {
  text: string;
  bbox: Rect;
  /** Normalized confidence 0..1 when available, null if WinRT engine does not expose score */
  confidence: number | null;
}

export interface OcrResult {
  blocks: OcrBlock[];
  fullText: string;
  languageTag: string;
  durationMs: number;
}

export interface RawImageFrame {
  width: number;
  height: number;
  format: 'bgra';
  buffer: Uint8Array;
}

export interface IOcrEngine {
  init(): Promise<void>;
  recognize(frame: RawImageFrame, languageTag: string, signal?: AbortSignal): Promise<OcrResult>;
  getInstalledLanguages(): Promise<string[]>;
  dispose(): Promise<void>;
}
