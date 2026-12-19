import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AZURE_F0_MONTHLY_LIMIT, type QuotaStats } from '@shared/types/config';

export function getMonthKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Tracks monthly Azure character usage against the 2,000,000 char/month F0 free tier
 * along with Google/Azure/Cache request counters.
 */
export class QuotaTracker {
  private readonly filePath: string;
  private stats: QuotaStats;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(userDataDir: string, fileName = 'quota-stats.json') {
    this.filePath = join(userDataDir, fileName);
    this.stats = this.createEmptyStats(getMonthKey());
  }

  async load(): Promise<QuotaStats> {
    const currentMonth = getMonthKey();
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<QuotaStats>;
      if (parsed.monthKey === currentMonth) {
        this.stats = {
          monthKey: currentMonth,
          azureCharsUsed: Math.max(0, Number(parsed.azureCharsUsed ?? 0)),
          azureMonthlyLimit: AZURE_F0_MONTHLY_LIMIT,
          googleRequestsCount: Math.max(0, Number(parsed.googleRequestsCount ?? 0)),
          azureRequestsCount: Math.max(0, Number(parsed.azureRequestsCount ?? 0)),
          localRequestsCount: Math.max(0, Number(parsed.localRequestsCount ?? 0)),
          cacheHitsCount: Math.max(0, Number(parsed.cacheHitsCount ?? 0))
        };
      } else {
        this.stats = this.createEmptyStats(currentMonth);
        await this.flush();
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[QuotaTracker] Failed to load quota stats:', err);
      }
      this.stats = this.createEmptyStats(currentMonth);
    }
    return this.getStats();
  }

  getStats(): QuotaStats {
    this.rolloverIfNeeded();
    return { ...this.stats };
  }

  hasAzureQuotaFor(charCount: number, safetyMargin = 1000): boolean {
    this.rolloverIfNeeded();
    return this.stats.azureCharsUsed + charCount <= this.stats.azureMonthlyLimit - safetyMargin;
  }

  recordAzureUsage(charCount: number): void {
    this.rolloverIfNeeded();
    this.stats.azureCharsUsed += Math.max(0, charCount);
    this.stats.azureRequestsCount += 1;
    this.scheduleSave();
  }

  recordGoogleUsage(): void {
    this.rolloverIfNeeded();
    this.stats.googleRequestsCount += 1;
    this.scheduleSave();
  }

  recordLocalUsage(): void {
    this.rolloverIfNeeded();
    this.stats.localRequestsCount += 1;
    this.scheduleSave();
  }

  recordCacheHit(): void {
    this.rolloverIfNeeded();
    this.stats.cacheHitsCount += 1;
    this.scheduleSave();
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.stats, null, 2), 'utf8');
  }

  private rolloverIfNeeded(): void {
    const currentMonth = getMonthKey();
    if (this.stats.monthKey !== currentMonth) {
      this.stats = this.createEmptyStats(currentMonth);
      this.scheduleSave();
    }
  }

  private createEmptyStats(monthKey: string): QuotaStats {
    return {
      monthKey,
      azureCharsUsed: 0,
      azureMonthlyLimit: AZURE_F0_MONTHLY_LIMIT,
      googleRequestsCount: 0,
      azureRequestsCount: 0,
      localRequestsCount: 0,
      cacheHitsCount: 0
    };
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush().catch((err) => {
        console.error('[QuotaTracker] Failed to persist stats:', err);
      });
    }, 1000);
  }
}
