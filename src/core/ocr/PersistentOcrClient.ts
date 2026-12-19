import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import type { IOcrEngine, OcrBlock, OcrResult, RawImageFrame } from '@shared/types/ocr';

interface WorkerResponse {
  id: number;
  ok: boolean;
  languageTag?: string;
  durationMs?: number;
  fullText?: string;
  blocks?: OcrBlock[];
  languages?: string[];
  error?: string;
}

interface PendingRequest {
  resolve: (res: WorkerResponse) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface PersistentOcrOptions {
  workerPath: string;
  requestTimeoutMs?: number;
  maxRestarts?: number;
}

/**
 * Manages a long-lived Windows.Media.Ocr worker process over length-prefixed binary stdin
 * and NDJSON stdout, eliminating cold-start latency and avoiding temp disk files.
 */
export class PersistentOcrClient implements IOcrEngine {
  private readonly workerPath: string;
  private readonly requestTimeoutMs: number;
  private readonly maxRestarts: number;

  private proc: ChildProcessWithoutNullStreams | null = null;
  private stdoutRl: ReadlineInterface | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextRequestId = 1;
  private restartCount = 0;
  private disposing = false;
  private startPromise: Promise<void> | null = null;

  constructor(options: PersistentOcrOptions) {
    this.workerPath = options.workerPath;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 2500;
    this.maxRestarts = options.maxRestarts ?? 5;
  }

  async init(): Promise<void> {
    if (this.proc && !this.proc.killed) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.spawnWorker().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async recognize(
    frame: RawImageFrame,
    languageTag: string,
    signal?: AbortSignal
  ): Promise<OcrResult> {
    if (signal?.aborted) {
      throw new Error('OCR request aborted before dispatch');
    }
    await this.init();

    const response = await this.sendCommand(
      {
        cmd: 'recognize',
        languageTag,
        width: frame.width,
        height: frame.height,
        dataLength: frame.buffer.length
      },
      frame.buffer instanceof Buffer ? frame.buffer : Buffer.from(frame.buffer),
      signal
    );

    if (!response.ok) {
      throw new Error(response.error ?? 'Unknown OCR worker error');
    }

    return {
      blocks: response.blocks ?? [],
      fullText: response.fullText ?? '',
      languageTag: response.languageTag ?? languageTag,
      durationMs: response.durationMs ?? 0
    };
  }

  async getInstalledLanguages(): Promise<string[]> {
    await this.init();
    const response = await this.sendCommand({ cmd: 'languages', dataLength: 0 });
    if (!response.ok) {
      throw new Error(response.error ?? 'Failed to query installed OCR languages');
    }
    return response.languages ?? [];
  }

  async dispose(): Promise<void> {
    this.disposing = true;
    this.rejectAllPending(new Error('OCR client disposed'));
    this.stdoutRl?.close();
    this.stdoutRl = null;

    if (this.proc) {
      try {
        this.proc.stdin.end();
      } catch (err) {
        console.warn('[PersistentOcrClient] stdin.end failed during dispose:', err);
      }
      this.proc.kill();
      this.proc = null;
    }
  }

  private async spawnWorker(): Promise<void> {
    if (!existsSync(this.workerPath)) {
      throw new Error(`OCR worker binary not found at: ${this.workerPath}`);
    }

    const child = spawn(this.workerPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    this.proc = child;
    this.stdoutRl = createInterface({ input: child.stdout, crlfDelay: Infinity });

    this.stdoutRl.on('line', (line) => {
      this.handleStdoutLine(line);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim();
      if (msg.length > 0) {
        console.warn('[OcrWorker stderr]', msg);
      }
    });

    child.on('exit', (code, signal) => {
      this.stdoutRl?.close();
      this.stdoutRl = null;
      this.proc = null;
      this.rejectAllPending(
        new Error(`OCR worker exited unexpectedly (code=${code}, signal=${signal})`)
      );

      if (!this.disposing && this.restartCount < this.maxRestarts) {
        this.restartCount++;
        console.warn(
          `[PersistentOcrClient] Worker crashed; will respawn on next request (${this.restartCount}/${this.maxRestarts})`
        );
      }
    });

    // Probe readiness via installed languages check so startup failure surfaces immediately
    const readyRes = await this.sendCommand({ cmd: 'languages', dataLength: 0 });
    if (!readyRes.ok) {
      throw new Error(readyRes.error ?? 'OCR worker failed readiness handshake');
    }
    this.restartCount = 0;
  }

  private sendCommand(
    header: Record<string, unknown>,
    binaryPayload?: Buffer,
    signal?: AbortSignal
  ): Promise<WorkerResponse> {
    const child = this.proc;
    if (!child || child.stdin.destroyed) {
      return Promise.reject(new Error('OCR worker process is not running'));
    }

    const id = this.nextRequestId++;
    const fullHeader = { id, ...header };
    const headerBuf = Buffer.from(JSON.stringify(fullHeader), 'utf8');
    const lenBuf = Buffer.allocUnsafe(4);
    lenBuf.writeInt32LE(headerBuf.length, 0);

    return new Promise<WorkerResponse>((resolve, reject) => {
      const onAbort = (): void => {
        const item = this.pending.get(id);
        if (item) {
          clearTimeout(item.timer);
          this.pending.delete(id);
          reject(new Error('OCR request aborted'));
        }
      };

      const timer = setTimeout(() => {
        const item = this.pending.get(id);
        if (item) {
          this.pending.delete(id);
          signal?.removeEventListener('abort', onAbort);
          reject(new Error(`OCR request #${id} timed out after ${this.requestTimeoutMs}ms`));
        }
      }, this.requestTimeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(res);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        timer
      });

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      try {
        child.stdin.write(lenBuf);
        child.stdin.write(headerBuf);
        if (binaryPayload && binaryPayload.length > 0) {
          child.stdin.write(binaryPayload);
        }
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private handleStdoutLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed: WorkerResponse;
    try {
      parsed = JSON.parse(trimmed) as WorkerResponse;
    } catch (err) {
      console.error('[PersistentOcrClient] Malformed JSON from worker:', trimmed, err);
      return;
    }

    const pendingItem = this.pending.get(parsed.id);
    if (!pendingItem) {
      return;
    }

    clearTimeout(pendingItem.timer);
    this.pending.delete(parsed.id);
    pendingItem.resolve(parsed);
  }

  private rejectAllPending(err: Error): void {
    for (const [id, item] of this.pending.entries()) {
      clearTimeout(item.timer);
      item.reject(err);
      this.pending.delete(id);
    }
  }
}
