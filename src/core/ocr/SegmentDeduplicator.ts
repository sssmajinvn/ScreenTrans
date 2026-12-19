import type { TextNormalizer } from './TextNormalizer';

export interface DeduplicationOptions {
  stripOverlappingLines: boolean;
  recentOverlapWindowSize: number;
  similarityThreshold?: number;
}

export type AutoWatchDecision =
  | { action: 'skip' }
  | { action: 'clear' }
  | {
      action: 'translate';
      textToTranslate: string;
      ocrLines: string[];
      fullText: string;
      strippedOldLineCount: number;
      isRevisitFromDifferentText: boolean;
    };

interface RecentSegmentRecord {
  lines: string[];
  fullText: string;
}

/**
 * Compares incoming OCR lines against the immediately preceding frame and a
 * bounded recent-session window to strip overlapping old lines in scrolling chat/dialogue boxes,
 * while still allowing re-display when the screen genuinely jumps back to an earlier line.
 */
export class SegmentDeduplicator {
  private readonly normalizer: TextNormalizer;
  private recentSegments: RecentSegmentRecord[] = [];
  private lastOcrLines: string[] = [];
  private lastOcrFullText = '';

  constructor(normalizer: TextNormalizer) {
    this.normalizer = normalizer;
  }

  clear(): void {
    this.recentSegments = [];
    this.lastOcrLines = [];
    this.lastOcrFullText = '';
  }

  onEmptyFrame(): void {
    this.lastOcrLines = [];
    this.lastOcrFullText = '';
  }

  getLastOcrFullText(): string {
    return this.lastOcrFullText;
  }

  recordDisplayed(ocrLines: string[], fullText: string, maxWindowSize = 12): void {
    const cleanLines = ocrLines.filter((l) => l.length > 0);
    this.lastOcrLines = [...cleanLines];
    this.lastOcrFullText = fullText;

    if (!fullText) return;

    const lastRecorded = this.recentSegments[this.recentSegments.length - 1];
    if (lastRecorded && this.normalizer.areEquivalent(lastRecorded.fullText, fullText)) {
      return;
    }

    this.recentSegments.push({ lines: [...cleanLines], fullText });
    const limit = Math.max(1, maxWindowSize);
    if (this.recentSegments.length > limit) {
      this.recentSegments = this.recentSegments.slice(-limit);
    }
  }

  evaluateAutoWatch(
    ocrLines: string[],
    currentDisplayedSourceText: string | null,
    options: DeduplicationOptions
  ): AutoWatchDecision {
    const cleanLines = ocrLines.filter((l) => l.length > 0);
    const fullText = this.normalizer.joinLines(cleanLines);
    const threshold = options.similarityThreshold ?? 0.9;

    if (cleanLines.length === 0 || !fullText) {
      return { action: 'clear' };
    }

    // 1. Exact/near match with the immediately preceding frame -> nothing changed
    if (
      this.lastOcrFullText &&
      this.normalizer.isNearDuplicate(fullText, this.lastOcrFullText, threshold)
    ) {
      if (currentDisplayedSourceText !== null) {
        return { action: 'skip' };
      }
    }

    if (
      currentDisplayedSourceText !== null &&
      this.normalizer.isNearDuplicate(fullText, currentDisplayedSourceText, threshold)
    ) {
      return { action: 'skip' };
    }

    // 2. If overlap stripping is disabled, translate whenever fullText differs from current
    if (!options.stripOverlappingLines) {
      return {
        action: 'translate',
        textToTranslate: fullText,
        ocrLines: cleanLines,
        fullText,
        strippedOldLineCount: 0,
        isRevisitFromDifferentText: false
      };
    }

    // 3. Compare line-by-line against bounded recent window + immediately preceding frame
    const windowSegments = this.recentSegments.slice(-Math.max(1, options.recentOverlapWindowSize));
    const recentLinesPool: string[] = [...this.lastOcrLines];
    for (const seg of windowSegments) {
      recentLinesPool.push(...seg.lines);
    }

    const newLines = cleanLines.filter(
      (line) => !this.containsNearLine(recentLinesPool, line, threshold)
    );
    const oldLineCount = cleanLines.length - newLines.length;

    // Case A: Mixed old overlapping lines + genuinely new lines -> translate ONLY the new lines
    if (newLines.length > 0 && oldLineCount > 0) {
      const strippedText = this.normalizer.joinLines(newLines);
      if (
        currentDisplayedSourceText !== null &&
        this.normalizer.isNearDuplicate(strippedText, currentDisplayedSourceText, threshold)
      ) {
        return { action: 'skip' };
      }
      return {
        action: 'translate',
        textToTranslate: strippedText,
        ocrLines: cleanLines,
        fullText,
        strippedOldLineCount: oldLineCount,
        isRevisitFromDifferentText: false
      };
    }

    // Case B: All lines are brand new
    if (newLines.length === cleanLines.length) {
      return {
        action: 'translate',
        textToTranslate: fullText,
        ocrLines: cleanLines,
        fullText,
        strippedOldLineCount: 0,
        isRevisitFromDifferentText: false
      };
    }

    // Case C: All lines already appeared in recentLinesPool (newLines.length === 0)
    const allInImmediatelyPrecedingFrame =
      this.lastOcrLines.length > 0 &&
      cleanLines.every((line) => this.containsNearLine(this.lastOcrLines, line, threshold));

    if (allInImmediatelyPrecedingFrame) {
      // Only leftover subset from the immediately preceding frame remains
      const matchesCurrentDisplayed =
        currentDisplayedSourceText !== null &&
        (this.normalizer.isNearDuplicate(fullText, currentDisplayedSourceText, threshold) ||
          cleanLines.some((line) =>
            this.normalizer.isNearDuplicate(line, currentDisplayedSourceText, threshold)
          ));

      if (matchesCurrentDisplayed) {
        return { action: 'skip' };
      }
      return { action: 'clear' };
    }

    // Screen text genuinely changed to an earlier segment from a different turn -> allow re-display!
    return {
      action: 'translate',
      textToTranslate: fullText,
      ocrLines: cleanLines,
      fullText,
      strippedOldLineCount: 0,
      isRevisitFromDifferentText: true
    };
  }

  private containsNearLine(pool: string[], targetLine: string, threshold: number): boolean {
    return pool.some((candidate) =>
      this.normalizer.isNearDuplicate(candidate, targetLine, threshold)
    );
  }
}
