import type { OcrBlock } from '@shared/types/ocr';

const CJK_CHAR_REGEX = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/g;
const STRIP_PUNCTUATION_REGEX = /[\s.,!?;:'"“”‘’\-–—…()[\]{}<>/\\|~`@#$%^&*_+=]/g;

/**
 * Normalizes raw OCR blocks/lines into clean dialogue text and checks equivalence
 * against previously translated text to prevent duplicate API calls.
 */
export class TextNormalizer {
  extractLines(blocks: OcrBlock[], fallbackRawText = ''): string[] {
    if (blocks.length > 0) {
      return blocks
        .map((b) => this.cleanLine(b.text))
        .filter((line) => line.length > 0);
    }
    return fallbackRawText
      .split(/\r?\n/)
      .map((line) => this.cleanLine(line))
      .filter((line) => line.length > 0);
  }

  normalizeBlocks(blocks: OcrBlock[]): string {
    return this.joinLines(this.extractLines(blocks));
  }

  normalizeRawText(rawText: string): string {
    return this.joinLines(this.extractLines([], rawText));
  }

  joinLines(lines: string[]): string {
    if (lines.length === 0) return '';

    let result = lines[0] ?? '';
    for (let i = 1; i < lines.length; i++) {
      const next = lines[i] ?? '';
      if (!next) continue;

      const prevEndsWithHyphen = /[a-zA-Z]-$/.test(result);
      const prevTail = result.slice(-1);
      const nextHead = next.slice(0, 1);
      const isCjkBoundary =
        CJK_CHAR_REGEX.test(prevTail) && CJK_CHAR_REGEX.test(nextHead);

      if (prevEndsWithHyphen) {
        result = result.slice(0, -1) + next;
      } else if (isCjkBoundary) {
        result += next;
      } else {
        result += ' ' + next;
      }
    }

    return result.trim();
  }

  areEquivalent(a: string, b: string): boolean {
    const normA = this.canonicalKey(a);
    const normB = this.canonicalKey(b);
    if (normA.length === 0 || normB.length === 0) {
      return normA === normB;
    }
    return normA === normB;
  }

  /**
   * Detects whether two OCR segments represent the same dialogue despite
   * minor OCR jitter (punctuation changes or 1-2 misread characters).
   */
  isNearDuplicate(a: string, b: string, minSimilarity = 0.9): boolean {
    if (this.areEquivalent(a, b)) {
      return true;
    }

    const strippedA = this.strippedKey(a);
    const strippedB = this.strippedKey(b);
    if (!strippedA || !strippedB) {
      return false;
    }
    if (strippedA === strippedB) {
      return true;
    }

    const maxLen = Math.max(strippedA.length, strippedB.length);
    if (maxLen < 8) {
      return false;
    }

    const lenDiff = Math.abs(strippedA.length - strippedB.length);
    if (lenDiff / maxLen > 1 - minSimilarity) {
      return false;
    }

    const distance = this.levenshtein(strippedA, strippedB);
    const similarity = 1 - distance / maxLen;
    return similarity >= minSimilarity;
  }

  private cleanLine(line: string): string {
    return line
      .replace(CONTROL_CHARS_REGEX, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private canonicalKey(text: string): string {
    return text.replace(/\s+/g, ' ').trim().toLowerCase();
  }

  private strippedKey(text: string): string {
    return text.toLowerCase().replace(STRIP_PUNCTUATION_REGEX, '');
  }

  private levenshtein(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    let prev = new Array<number>(n + 1);
    let curr = new Array<number>(n + 1);

    for (let j = 0; j <= n; j++) {
      prev[j] = j;
    }

    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        const del = (prev[j] ?? 0) + 1;
        const ins = (curr[j - 1] ?? 0) + 1;
        const sub = (prev[j - 1] ?? 0) + cost;
        curr[j] = Math.min(del, ins, sub);
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }

    return prev[n] ?? 0;
  }
}
