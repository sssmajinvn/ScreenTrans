import type { RawImageFrame } from '@shared/types/ocr';

export interface ImageDiffOptions {
  /** Sample every Nth pixel to keep CPU overhead near zero */
  pixelStride?: number;
  /** Minimum per-channel delta (0..255) to treat a sampled pixel as changed */
  channelTolerance?: number;
  /** Minimum fraction (0..1) of sampled pixels that must differ */
  changeRatioThreshold?: number;
}

export interface ImageDiffResult {
  changed: boolean;
  changeRatio: number;
  sampledPixels: number;
}

/**
 * Lightweight BGRA pixel-sampling diff gate to avoid redundant OCR calls
 * while tolerating subtle anti-aliasing or animated background noise in games.
 */
export class ImageDiffEngine {
  private readonly pixelStride: number;
  private readonly channelTolerance: number;
  private readonly changeRatioThreshold: number;
  private previousSignature: Uint8Array | null = null;
  private previousWidth = 0;
  private previousHeight = 0;

  constructor(options: ImageDiffOptions = {}) {
    this.pixelStride = Math.max(1, options.pixelStride ?? 4);
    this.channelTolerance = Math.max(0, options.channelTolerance ?? 14);
    this.changeRatioThreshold = options.changeRatioThreshold ?? 0.012;
  }

  reset(): void {
    this.previousSignature = null;
    this.previousWidth = 0;
    this.previousHeight = 0;
  }

  evaluate(frame: RawImageFrame): ImageDiffResult {
    const totalPixels = frame.width * frame.height;
    if (totalPixels <= 0 || frame.buffer.length < totalPixels * 4) {
      return { changed: false, changeRatio: 0, sampledPixels: 0 };
    }

    const sampledPixels = Math.ceil(totalPixels / this.pixelStride);
    const signature = new Uint8Array(sampledPixels * 3);
    const buf = frame.buffer;
    const byteStep = this.pixelStride * 4;

    let sigIdx = 0;
    for (let byteOffset = 0; byteOffset < totalPixels * 4; byteOffset += byteStep) {
      signature[sigIdx++] = buf[byteOffset] ?? 0;     // B
      signature[sigIdx++] = buf[byteOffset + 1] ?? 0; // G
      signature[sigIdx++] = buf[byteOffset + 2] ?? 0; // R
    }

    if (
      this.previousSignature === null ||
      this.previousWidth !== frame.width ||
      this.previousHeight !== frame.height ||
      this.previousSignature.length !== signature.length
    ) {
      this.previousSignature = signature;
      this.previousWidth = frame.width;
      this.previousHeight = frame.height;
      return { changed: true, changeRatio: 1, sampledPixels };
    }

    let changedCount = 0;
    const prev = this.previousSignature;
    const tol = this.channelTolerance;

    for (let i = 0; i < signature.length; i += 3) {
      const db = Math.abs((signature[i] ?? 0) - (prev[i] ?? 0));
      const dg = Math.abs((signature[i + 1] ?? 0) - (prev[i + 1] ?? 0));
      const dr = Math.abs((signature[i + 2] ?? 0) - (prev[i + 2] ?? 0));
      if (db > tol || dg > tol || dr > tol) {
        changedCount++;
      }
    }

    const changeRatio = sampledPixels > 0 ? changedCount / sampledPixels : 0;
    const changed = changeRatio >= this.changeRatioThreshold;

    if (changed) {
      this.previousSignature = signature;
    }

    return { changed, changeRatio, sampledPixels };
  }
}
