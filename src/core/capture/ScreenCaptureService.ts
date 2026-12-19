import { desktopCapturer, screen } from 'electron';
import type { Rect, RegionRect } from '@shared/types/geometry';
import type { RawImageFrame } from '@shared/types/ocr';

/**
 * Pure helper to compute physical crop coordinates from a saved RegionRect
 * against the actual captured thumbnail dimensions, guaranteeing DPI alignment.
 */
export function computeNormalizedCropRect(
  roi: RegionRect,
  displayDipSize: { width: number; height: number },
  thumbnailSize: { width: number; height: number }
): Rect {
  const scaleX = displayDipSize.width > 0 ? thumbnailSize.width / displayDipSize.width : roi.scaleFactor;
  const scaleY = displayDipSize.height > 0 ? thumbnailSize.height / displayDipSize.height : roi.scaleFactor;

  const rawX = Math.round(roi.dipBounds.x * scaleX);
  const rawY = Math.round(roi.dipBounds.y * scaleY);
  const rawW = Math.round(roi.dipBounds.width * scaleX);
  const rawH = Math.round(roi.dipBounds.height * scaleY);

  const x = Math.max(0, Math.min(rawX, Math.max(0, thumbnailSize.width - 1)));
  const y = Math.max(0, Math.min(rawY, Math.max(0, thumbnailSize.height - 1)));
  const width = Math.max(1, Math.min(rawW, thumbnailSize.width - x));
  const height = Math.max(1, Math.min(rawH, thumbnailSize.height - y));

  return { x, y, width, height };
}

export class ScreenCaptureService {
  /**
   * Captures the exact physical pixel region described by `roi` on its target display.
   */
  async captureRegion(roi: RegionRect): Promise<RawImageFrame> {
    const displays = screen.getAllDisplays();
    const targetDisplay =
      displays.find((d) => d.id === roi.displayId) ?? screen.getPrimaryDisplay();

    const targetWidth = Math.max(1, Math.round(targetDisplay.size.width * targetDisplay.scaleFactor));
    const targetHeight = Math.max(1, Math.round(targetDisplay.size.height * targetDisplay.scaleFactor));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetWidth, height: targetHeight },
      fetchWindowIcons: false
    });

    const source =
      sources.find((s) => s.display_id === String(targetDisplay.id)) ?? sources[0];

    if (!source) {
      throw new Error('No screen capture source returned by desktopCapturer');
    }

    const fullImage = source.thumbnail;
    const thumbSize = fullImage.getSize();
    if (thumbSize.width <= 0 || thumbSize.height <= 0) {
      throw new Error('Captured screen thumbnail has empty dimensions');
    }

    const cropRect = computeNormalizedCropRect(roi, targetDisplay.size, thumbSize);
    const cropped = fullImage.crop(cropRect);
    const croppedSize = cropped.getSize();

    if (croppedSize.width <= 0 || croppedSize.height <= 0) {
      throw new Error('Cropped ROI image has empty dimensions');
    }

    const bitmap = cropped.toBitmap();
    return {
      width: croppedSize.width,
      height: croppedSize.height,
      format: 'bgra',
      buffer: bitmap
    };
  }
}
