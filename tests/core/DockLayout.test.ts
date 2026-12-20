import { describe, expect, it } from 'vitest';
import { computeDockedHistoryBounds } from '@shared/utils/dockLayout';

describe('computeDockedHistoryBounds', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
  const translation = { x: 500, y: 600, width: 700, height: 140 };
  const historySize = { width: 400, height: 220 };

  it('docks history flush on top, bottom, left, and right of translation overlay', () => {
    expect(computeDockedHistoryBounds(translation, historySize, 'top', workArea)).toEqual({
      x: 500,
      y: 380,
      width: 400,
      height: 220
    });

    expect(computeDockedHistoryBounds(translation, historySize, 'bottom', workArea)).toEqual({
      x: 500,
      y: 740,
      width: 400,
      height: 220
    });

    expect(computeDockedHistoryBounds(translation, historySize, 'left', workArea)).toEqual({
      x: 100,
      y: 600,
      width: 400,
      height: 220
    });

    expect(computeDockedHistoryBounds(translation, historySize, 'right', workArea)).toEqual({
      x: 1200,
      y: 600,
      width: 400,
      height: 220
    });
  });

  it('clamps docked bounds safely within display workArea edges', () => {
    const nearTopEdge = { x: 100, y: 50, width: 600, height: 140 };
    const dockedTop = computeDockedHistoryBounds(nearTopEdge, historySize, 'top', workArea);
    expect(dockedTop.y).toBe(0);
    expect(dockedTop.x).toBe(100);

    const nearRightEdge = { x: 1600, y: 400, width: 300, height: 140 };
    const dockedRight = computeDockedHistoryBounds(nearRightEdge, historySize, 'right', workArea);
    expect(dockedRight.x + dockedRight.width).toBeLessThanOrEqual(workArea.width);
  });
});
