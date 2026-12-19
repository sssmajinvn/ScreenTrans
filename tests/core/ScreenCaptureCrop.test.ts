import { describe, expect, it } from 'vitest';
import { computeNormalizedCropRect } from '@core/capture/ScreenCaptureService';
import type { RegionRect } from '@shared/types/geometry';

describe('computeNormalizedCropRect (Windows DPI Scaling)', () => {
  it('scales DIP coordinates accurately at 125% and 150% DPI scaling', () => {
    const roi150: RegionRect = {
      displayId: 1,
      scaleFactor: 1.5,
      dipBounds: { x: 100, y: 200, width: 400, height: 120 },
      pixelBounds: { x: 150, y: 300, width: 600, height: 180 }
    };

    // Display is 1707x1067 DIP -> 2560x1600 physical pixels at 150%
    const crop = computeNormalizedCropRect(
      roi150,
      { width: 1707, height: 1067 },
      { width: 2560, height: 1600 }
    );

    expect(crop.x).toBe(150);
    expect(crop.y).toBe(300);
    expect(crop.width).toBe(600);
    expect(crop.height).toBe(180);
  });

  it('clamps crop rect safely within thumbnail bounds', () => {
    const roi: RegionRect = {
      displayId: 2,
      scaleFactor: 1.25,
      dipBounds: { x: 1500, y: 800, width: 300, height: 200 },
      pixelBounds: { x: 1875, y: 1000, width: 375, height: 250 }
    };

    const crop = computeNormalizedCropRect(
      roi,
      { width: 1536, height: 864 },
      { width: 1920, height: 1080 }
    );

    expect(crop.x).toBe(1875);
    expect(crop.y).toBe(1000);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1080);
  });
});
