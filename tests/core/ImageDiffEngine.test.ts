import { describe, expect, it } from 'vitest';
import { ImageDiffEngine } from '@core/capture/ImageDiffEngine';
import type { RawImageFrame } from '@shared/types/ocr';

function makeSolidFrame(width: number, height: number, b: number, g: number, r: number): RawImageFrame {
  const buffer = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    buffer[off] = b;
    buffer[off + 1] = g;
    buffer[off + 2] = r;
    buffer[off + 3] = 255;
  }
  return { width, height, format: 'bgra', buffer };
}

describe('ImageDiffEngine', () => {
  it('treats first frame as changed and identical second frame as unchanged', () => {
    const diff = new ImageDiffEngine({ pixelStride: 2, channelTolerance: 10, changeRatioThreshold: 0.02 });
    const f1 = makeSolidFrame(40, 20, 20, 20, 20);
    const f2 = makeSolidFrame(40, 20, 20, 20, 20);

    expect(diff.evaluate(f1).changed).toBe(true);
    expect(diff.evaluate(f2).changed).toBe(false);
  });

  it('ignores minor jitter within channelTolerance', () => {
    const diff = new ImageDiffEngine({ pixelStride: 1, channelTolerance: 15, changeRatioThreshold: 0.02 });
    const f1 = makeSolidFrame(20, 20, 50, 50, 50);
    const f2 = makeSolidFrame(20, 20, 55, 58, 52);

    expect(diff.evaluate(f1).changed).toBe(true);
    expect(diff.evaluate(f2).changed).toBe(false);
  });

  it('detects significant visual changes when ratio exceeds threshold', () => {
    const diff = new ImageDiffEngine({ pixelStride: 1, channelTolerance: 10, changeRatioThreshold: 0.05 });
    const f1 = makeSolidFrame(20, 20, 0, 0, 0);
    const f2 = makeSolidFrame(20, 20, 0, 0, 0);

    // Paint 10% of pixels bright white
    for (let i = 0; i < 40; i++) {
      const off = i * 4;
      f2.buffer[off] = 255;
      f2.buffer[off + 1] = 255;
      f2.buffer[off + 2] = 255;
    }

    expect(diff.evaluate(f1).changed).toBe(true);
    const res = diff.evaluate(f2);
    expect(res.changed).toBe(true);
    expect(res.changeRatio).toBeGreaterThanOrEqual(0.05);
  });
});
