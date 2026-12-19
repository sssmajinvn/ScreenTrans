import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TranslationCache } from '@core/cache/TranslationCache';

describe('TranslationCache', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('evicts least-recently-used entry when capacity is reached', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-cache-'));
    tempDirs.push(dir);

    const cache = new TranslationCache({ userDataDir: dir, maxEntries: 50, persistToDisk: false });
    for (let i = 0; i < 50; i++) {
      cache.set('en', 'vi', `line-${i}`, {
        translatedText: `dich-${i}`,
        originalProvider: 'G',
        cachedAt: i
      });
    }

    // Access line-0 so it becomes MRU; line-1 is now LRU
    expect(cache.get('en', 'vi', 'line-0')?.translatedText).toBe('dich-0');

    cache.set('en', 'vi', 'line-50', {
      translatedText: 'dich-50',
      originalProvider: 'AZ',
      cachedAt: 50
    });

    expect(cache.size()).toBe(50);
    expect(cache.get('en', 'vi', 'line-0')).not.toBeNull();
    expect(cache.get('en', 'vi', 'line-1')).toBeNull();
  });

  it('persists and reloads entries across instances', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gamelens-cache-persist-'));
    tempDirs.push(dir);

    const c1 = new TranslationCache({ userDataDir: dir, persistToDisk: true });
    c1.set('en', 'vi', 'Press Start', {
      translatedText: 'Nhấn Bắt Đầu',
      originalProvider: 'G',
      cachedAt: 123
    });
    await c1.flush();

    const c2 = new TranslationCache({ userDataDir: dir, persistToDisk: true });
    await c2.load();
    expect(c2.get('en', 'vi', 'Press Start')?.translatedText).toBe('Nhấn Bắt Đầu');
  });
});
