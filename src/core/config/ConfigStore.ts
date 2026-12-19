import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppConfigPersistedSchema } from '@shared/schemas/ipc.schemas';
import {
  DEFAULT_APP_CONFIG,
  type AppConfig,
  type AppConfigUpdate
} from '@shared/types/config';
import type { RegionRect } from '@shared/types/geometry';

/**
 * Persists non-secret application configuration in JSON on disk.
 * Secrets (e.g. Azure API key) are intentionally excluded and managed by SecretStore.
 */
export class ConfigStore {
  private readonly filePath: string;
  private config: AppConfig;

  constructor(userDataDir: string, fileName = 'config.json') {
    this.filePath = join(userDataDir, fileName);
    this.config = structuredClone(DEFAULT_APP_CONFIG);
  }

  async load(): Promise<AppConfig> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsedJson: unknown = JSON.parse(raw);
      const merged = this.mergeWithDefaults(parsedJson);
      const validated = AppConfigPersistedSchema.safeParse(merged);
      if (validated.success) {
        this.config = validated.data;
      } else {
        console.warn('[ConfigStore] Invalid persisted config; falling back to defaults:', validated.error.issues);
        this.config = structuredClone(DEFAULT_APP_CONFIG);
        await this.save();
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.error('[ConfigStore] Failed to load config:', err);
      }
      this.config = structuredClone(DEFAULT_APP_CONFIG);
    }
    return this.get();
  }

  get(): AppConfig {
    return structuredClone(this.config);
  }

  async update(patch: AppConfigUpdate): Promise<AppConfig> {
    this.config = {
      ...this.config,
      ...patch,
      localLlm: {
        ...this.config.localLlm,
        ...(patch.localLlm ?? {})
      },
      shortcuts: {
        ...this.config.shortcuts,
        ...(patch.shortcuts ?? {})
      },
      overlayStyle: {
        ...this.config.overlayStyle,
        ...(patch.overlayStyle ?? {})
      }
    };
    await this.save();
    return this.get();
  }

  async setRoi(roi: RegionRect | null): Promise<AppConfig> {
    this.config = {
      ...this.config,
      roi
    };
    await this.save();
    return this.get();
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.config, null, 2), 'utf8');
  }

  private mergeWithDefaults(raw: unknown): AppConfig {
    if (typeof raw !== 'object' || raw === null) {
      return structuredClone(DEFAULT_APP_CONFIG);
    }
    const record = raw as Partial<AppConfig>;
    return {
      ...DEFAULT_APP_CONFIG,
      ...record,
      localLlm: {
        ...DEFAULT_APP_CONFIG.localLlm,
        ...(record.localLlm ?? {})
      },
      shortcuts: {
        ...DEFAULT_APP_CONFIG.shortcuts,
        ...(record.shortcuts ?? {})
      },
      overlayStyle: {
        ...DEFAULT_APP_CONFIG.overlayStyle,
        ...(record.overlayStyle ?? {})
      }
    };
  }
}
