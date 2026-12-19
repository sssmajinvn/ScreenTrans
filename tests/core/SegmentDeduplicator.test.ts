import { describe, expect, it } from 'vitest';
import { SegmentDeduplicator } from '@core/ocr/SegmentDeduplicator';
import { TextNormalizer } from '@core/ocr/TextNormalizer';

describe('SegmentDeduplicator', () => {
  const normalizer = new TextNormalizer();

  it('strips overlapping old lines in scrolling chat boxes so only new lines are translated', () => {
    const dedup = new SegmentDeduplicator(normalizer);
    const opts = { stripOverlappingLines: true, recentOverlapWindowSize: 12 };

    const d1 = dedup.evaluateAutoWatch(['Hello hero.', 'Ready for battle?'], null, opts);
    expect(d1.action).toBe('translate');
    if (d1.action === 'translate') {
      expect(d1.textToTranslate).toBe('Hello hero. Ready for battle?');
    }
    dedup.recordDisplayed(['Hello hero.', 'Ready for battle?'], 'Hello hero. Ready for battle?', 12);

    // Chat scrolls up: 'Ready for battle?' overlaps, only 'Press E to start.' is new
    const d2 = dedup.evaluateAutoWatch(
      ['Ready for battle?', 'Press E to start.'],
      'Hello hero. Ready for battle?',
      opts
    );
    expect(d2.action).toBe('translate');
    if (d2.action === 'translate') {
      expect(d2.textToTranslate).toBe('Press E to start.');
      expect(d2.strippedOldLineCount).toBe(1);
    }
  });

  it('skips when the ROI frame has not changed from the previous capture', () => {
    const dedup = new SegmentDeduplicator(normalizer);
    const opts = { stripOverlappingLines: true, recentOverlapWindowSize: 12 };

    dedup.recordDisplayed(['Ready for battle?', 'Press E to start.'], 'Ready for battle? Press E to start.', 12);

    // Even though currentDisplayedSourceText only kept the stripped new line ('Press E to start.'),
    // seeing the exact same full frame again must skip without re-translating.
    const dRepeat = dedup.evaluateAutoWatch(
      ['Ready for battle?', 'Press E to start.'],
      'Press E to start.',
      opts
    );
    expect(dRepeat.action).toBe('skip');
  });

  it('allows re-displaying an earlier sentence when jumping back from a different sentence', () => {
    const dedup = new SegmentDeduplicator(normalizer);
    const opts = { stripOverlappingLines: true, recentOverlapWindowSize: 12 };

    dedup.recordDisplayed(['Sentence Alpha.'], 'Sentence Alpha.', 12);
    dedup.recordDisplayed(['Sentence Beta.'], 'Sentence Beta.', 12);

    // Screen genuinely changes from 'Sentence Beta.' back to 'Sentence Alpha.'
    const dRevisit = dedup.evaluateAutoWatch(['Sentence Alpha.'], 'Sentence Beta.', opts);
    expect(dRevisit.action).toBe('translate');
    if (dRevisit.action === 'translate') {
      expect(dRevisit.textToTranslate).toBe('Sentence Alpha.');
      expect(dRevisit.isRevisitFromDifferentText).toBe(true);
    }
  });

  it('returns clear when only leftover subset of immediately preceding frame remains', () => {
    const dedup = new SegmentDeduplicator(normalizer);
    const opts = { stripOverlappingLines: true, recentOverlapWindowSize: 12 };

    dedup.recordDisplayed(['Old upper line.', 'Current lower line.'], 'Old upper line. Current lower line.', 12);

    // Suppose 'Current lower line.' disappears, leaving only 'Old upper line.'
    const dLeftover = dedup.evaluateAutoWatch(['Old upper line.'], 'Current lower line.', opts);
    expect(dLeftover.action).toBe('clear');
  });

  it('respects bounded recentOverlapWindowSize so distant old lines do not strip future text', () => {
    const dedup = new SegmentDeduplicator(normalizer);
    const opts = { stripOverlappingLines: true, recentOverlapWindowSize: 3 };

    dedup.recordDisplayed(['Repeated system prompt'], 'Repeated system prompt', 3);
    dedup.recordDisplayed(['Line 2'], 'Line 2', 3);
    dedup.recordDisplayed(['Line 3'], 'Line 3', 3);
    dedup.recordDisplayed(['Line 4'], 'Line 4', 3); // Evicts 'Repeated system prompt'

    const dLater = dedup.evaluateAutoWatch(
      ['Repeated system prompt', 'Brand new line'],
      'Line 4',
      opts
    );
    expect(dLater.action).toBe('translate');
    if (dLater.action === 'translate') {
      expect(dLater.textToTranslate).toBe('Repeated system prompt Brand new line');
      expect(dLater.strippedOldLineCount).toBe(0);
    }
  });
});
