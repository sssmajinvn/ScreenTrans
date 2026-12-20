import type { Rect } from '@shared/types/geometry';
import type { HistoryDockSide } from '@shared/types/overlay';

/**
 * Computes docked bounds for the History overlay glued flush to the requested side
 * of the Translation overlay, clamped cleanly inside the target display workArea.
 */
export function computeDockedHistoryBounds(
  translationBounds: Rect,
  historySize: { width: number; height: number },
  dockSide: HistoryDockSide,
  workArea: Rect
): Rect {
  const width = Math.min(Math.max(220, Math.round(historySize.width)), workArea.width);
  const height = Math.min(Math.max(96, Math.round(historySize.height)), workArea.height);

  let rawX = translationBounds.x;
  let rawY = translationBounds.y;

  switch (dockSide) {
    case 'top':
      rawX = translationBounds.x;
      rawY = translationBounds.y - height;
      break;
    case 'bottom':
      rawX = translationBounds.x;
      rawY = translationBounds.y + translationBounds.height;
      break;
    case 'left':
      rawX = translationBounds.x - width;
      rawY = translationBounds.y;
      break;
    case 'right':
      rawX = translationBounds.x + translationBounds.width;
      rawY = translationBounds.y;
      break;
  }

  const x = Math.max(
    workArea.x,
    Math.min(Math.round(rawX), workArea.x + workArea.width - width)
  );
  const y = Math.max(
    workArea.y,
    Math.min(Math.round(rawY), workArea.y + workArea.height - height)
  );

  return { x, y, width, height };
}
