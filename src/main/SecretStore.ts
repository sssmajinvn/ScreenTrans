import { safeStorage } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Manages sensitive credentials (Azure Translator API Key) in the Main Process
 * using OS-backed Electron safeStorage (Windows DPAPI).
 */
export class SecretStore {
  private readonly filePath: string;
  private cachedAzureKey = '';

  constructor(userDataDir: string, fileName = 'secrets.bin') {
    this.filePath = join(userDataDir, fileName);
  }

  async load(): Promise<void> {
    try {
      const encrypted = await readFile(this.filePath);
      if (safeStorage.isEncryptionAvailable()) {
        this.cachedAzureKey = safeStorage.decryptString(encrypted).trim();
        return;
      }
      console.warn('[SecretStore] OS safeStorage encryption unavailable; skipping encrypted secret load');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[SecretStore] Failed to read encrypted secret:', err);
      }
    }

    const envFallback = process.env['GAMELENS_AZURE_KEY']?.trim() ?? '';
    if (envFallback) {
      this.cachedAzureKey = envFallback;
    }
  }

  getAzureKey(): string {
    return this.cachedAzureKey;
  }

  hasAzureKey(): boolean {
    return this.cachedAzureKey.length > 0;
  }

  async setAzureKey(apiKey: string): Promise<void> {
    const cleaned = apiKey.trim();
    this.cachedAzureKey = cleaned;

    if (!cleaned) {
      await rm(this.filePath, { force: true });
      return;
    }

    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI safeStorage encryption is unavailable in this environment');
    }

    const encrypted = safeStorage.encryptString(cleaned);
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, encrypted);
  }
}
