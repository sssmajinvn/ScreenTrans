import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TranslationSourceTag } from '@shared/types/translation';

export interface CachedTranslation {
  translatedText: string;
  detectedSourceLang?: string;
  originalProvider: TranslationSourceTag;
  cachedAt: number;
}

interface CacheEntryRecord {
  key: string;
  value: CachedTranslation;
}

export interface TranslationCacheOptions {
  userDataDir: string;
  maxEntries?: number;
  persistToDisk?: boolean;
  fileName?: string;
}

/**
 * SHA-256 keyed LRU cache with optional debounced disk persistence.
 * Uses JavaScript Map insertion order for O(1) get/set/evict.
 */
export class TranslationCache {
  private readonly filePath: string;
  private readonly maxEntries: number;
  private persistToDisk: boolean;
  private readonly map = new Map<string, CachedTranslation>();
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(options: TranslationCacheOptions) {
    this.filePath = join(options.userDataDir, options.fileName ?? 'translation-cache.json');
    this.maxEntries = Math.max(50, options.maxEntries ?? 1500);
    this.persistToDisk = options.persistToDisk ?? true;
  }

  static buildKey(sourceLang: string, targetLang: string, normalizedText: string): string {
    return createHash('sha256')
      .update(`${sourceLang.toLowerCase()}|${targetLang.toLowerCase()}|${normalizedText}`)
      .digest('hex');
  }

  async load(): Promise<void> {
    if (!this.persistToDisk) return;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const records = JSON.parse(raw) as unknown;
      if (!Array.isArray(records)) return;

      this.map.clear();
      for (const item of records) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof (item as CacheEntryRecord).key === 'string' &&
          typeof (item as CacheEntryRecord).value?.translatedText === 'string'
        ) {
          const rec = item as CacheEntryRecord;
          this.map.set(rec.key, rec.value);
          if (this.map.size >= this.maxEntries) {
            break;
          }
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[TranslationCache] Failed to load persisted cache:', err);
      }
    }
  }

  setPersistEnabled(enabled: boolean): void {
    this.persistToDisk = enabled;
  }

  get(sourceLang: string, targetLang: string, normalizedText: string): CachedTranslation | null {
    const key = TranslationCache.buildKey(sourceLang, targetLang, normalizedText);
    const existing = this.map.get(key);
    if (!existing) {
      return null;
    }
    // Promote to most-recently-used
    this.map.delete(key);
    this.map.set(key, existing);
    return existing;
  }

  set(
    sourceLang: string,
    targetLang: string,
    normalizedText: string,
    entry: CachedTranslation
  ): void {
    const key = TranslationCache.buildKey(sourceLang, targetLang, normalizedText);
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, entry);
    this.schedulePersist();
  }

  size(): number {
    return this.map.size;
  }

  async clear(): Promise<void> {
    this.map.clear();
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.persistToDisk) {
      await this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.persistToDisk) return;

    const records: CacheEntryRecord[] = [];
    for (const [key, value] of this.map.entries()) {
      records.push({ key, value });
    }
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(records), 'utf8');
  }

  private schedulePersist(): void {
    if (!this.persistToDisk) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flush().catch((err) => {
        console.error('[TranslationCache] Failed to persist cache to disk:', err);
      });
    }, 1500);
  }
}
