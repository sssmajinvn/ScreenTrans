import { describe, expect, it } from 'vitest';
import { TextNormalizer } from '@core/ocr/TextNormalizer';

describe('TextNormalizer', () => {
  const normalizer = new TextNormalizer();

  it('joins Latin lines with spaces and strips hyphenated line breaks', () => {
    const result = normalizer.normalizeBlocks([
      { text: 'Welcome to the king-', bbox: { x: 0, y: 0, width: 10, height: 10 }, confidence: null },
      { text: 'dom of Eldoria!', bbox: { x: 0, y: 12, width: 10, height: 10 }, confidence: null }
    ]);
    expect(result).toBe('Welcome to the kingdom of Eldoria!');
  });

  it('joins CJK lines without inserting bogus spaces', () => {
    const result = normalizer.normalizeRawText('勇者よ、\n目を覚ませ！');
    expect(result).toBe('勇者よ、目を覚ませ！');
  });

  it('strips control characters and treats case/whitespace variants as equivalent', () => {
    const cleaned = normalizer.normalizeRawText('Hello\u0007   World\n');
    expect(cleaned).toBe('Hello World');
    expect(normalizer.areEquivalent('Hello World', '  hello   world ')).toBe(true);
  });

  it('detects near-duplicate OCR jitter while distinguishing different dialogue', () => {
    expect(
      normalizer.isNearDuplicate(
        'Watch out! The dragon is attacking!',
        'Watch out. The dragon is attacking'
      )
    ).toBe(true);
    expect(
      normalizer.isNearDuplicate(
        'Welcome to Eldoria, traveler.',
        'WeIcome to Eldoria, traveler.'
      )
    ).toBe(true);
    expect(
      normalizer.isNearDuplicate(
        'Watch out! The dragon is attacking!',
        'Press E to open the ancient chest.'
      )
    ).toBe(false);
  });
});
