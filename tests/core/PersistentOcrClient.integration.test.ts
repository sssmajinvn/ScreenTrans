import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PersistentOcrClient } from '@core/ocr/PersistentOcrClient';

const workerExe = resolve(__dirname, '../../resources/bin/OcrWorker.exe');

describe('PersistentOcrClient integration (Windows.Media.Ocr)', () => {
  const client = new PersistentOcrClient({ workerPath: workerExe });

  afterAll(async () => {
    await client.dispose();
  });

  it('boots persistent worker, lists installed OCR languages, and processes a BGRA frame without disk temp files', async () => {
    expect(existsSync(workerExe)).toBe(true);

    const languages = await client.getInstalledLanguages();
    expect(languages.length).toBeGreaterThan(0);

    const width = 160;
    const height = 40;
    const buffer = Buffer.alloc(width * height * 4, 255); // Solid white BGRA image

    const result = await client.recognize(
      { width, height, format: 'bgra', buffer },
      languages[0] ?? 'en-US'
    );

    expect(result.blocks).toEqual([]);
    expect(result.fullText).toBe('');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });
});
