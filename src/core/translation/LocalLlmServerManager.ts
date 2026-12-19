import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Readable } from 'node:stream';
import type { LocalLlmConfig } from '@shared/types/config';
import type { LocalLlmRuntimeState } from '@shared/types/translation';

export interface LocalLlmServerOptions {
  initialConfig: LocalLlmConfig;
  onStateChange?: (state: LocalLlmRuntimeState) => void;
}

/**
 * Manages a persistent local llama-server.exe sidecar process for Hy-MT2-1.8B.
 * Keeps the model hot in VRAM/RAM with single-slot KV-cache prompt prefix reuse.
 */
export class LocalLlmServerManager {
  private config: LocalLlmConfig;
  private readonly onStateChange?: (state: LocalLlmRuntimeState) => void;

  private proc: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private startPromise: Promise<void> | null = null;
  private stopping = false;
  private state: LocalLlmRuntimeState;

  constructor(options: LocalLlmServerOptions) {
    this.config = { ...options.initialConfig };
    this.onStateChange = options.onStateChange;
    this.state = {
      status: 'stopped',
      port: this.config.port
    };
  }

  getConfig(): LocalLlmConfig {
    return { ...this.config };
  }

  getState(): LocalLlmRuntimeState {
    return { ...this.state };
  }

  isReady(): boolean {
    return this.state.status === 'ready' && this.proc !== null && !this.proc.killed;
  }

  isConfigured(): boolean {
    return (
      this.config.enabled &&
      existsSync(this.config.serverBinaryPath) &&
      existsSync(this.config.modelPath)
    );
  }

  recordMetrics(ttftMs?: number, cacheHitTokens?: number): void {
    let changed = false;
    if (ttftMs !== undefined && this.state.lastTtftMs !== ttftMs) {
      this.state.lastTtftMs = ttftMs;
      changed = true;
    }
    if (cacheHitTokens !== undefined && this.state.lastCacheHitTokens !== cacheHitTokens) {
      this.state.lastCacheHitTokens = cacheHitTokens;
      changed = true;
    }
    if (changed) {
      this.emitState();
    }
  }

  async updateConfig(nextConfig: LocalLlmConfig): Promise<void> {
    const needsRestart =
      this.config.serverBinaryPath !== nextConfig.serverBinaryPath ||
      this.config.modelPath !== nextConfig.modelPath ||
      this.config.port !== nextConfig.port ||
      this.config.gpuLayers !== nextConfig.gpuLayers ||
      this.config.contextSize !== nextConfig.contextSize ||
      this.config.promptCaching !== nextConfig.promptCaching ||
      this.config.systemPrompt !== nextConfig.systemPrompt;

    const wasEnabled = this.config.enabled;
    this.config = { ...nextConfig };
    this.state.port = nextConfig.port;

    if (!nextConfig.enabled) {
      await this.stop();
      return;
    }

    if (needsRestart && (this.proc !== null || !wasEnabled)) {
      await this.stop();
      await this.start();
    }
  }

  async start(): Promise<void> {
    if (this.isReady()) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.launchAndWait().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.proc;
    this.proc = null;

    if (child && !child.killed) {
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch (err) {
            console.warn('[LocalLlmServer] Force kill failed:', err);
          }
          resolve();
        }, 2000);

        child.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });

        try {
          child.kill('SIGTERM');
        } catch (err) {
          clearTimeout(forceTimer);
          console.warn('[LocalLlmServer] SIGTERM failed:', err);
          resolve();
        }
      });
    }

    this.stopping = false;
    this.setState({
      status: 'stopped',
      port: this.config.port,
      lastError: undefined
    });
  }

  private async launchAndWait(): Promise<void> {
    if (!this.config.serverBinaryPath.toLowerCase().endsWith('.exe')) {
      const msg = 'Đường dẫn serverBinaryPath phải trỏ tới file thực thi .exe';
      this.setState({ status: 'error', port: this.config.port, lastError: msg });
      throw new Error(msg);
    }

    if (!existsSync(this.config.serverBinaryPath)) {
      const msg = `Không tìm thấy llama-server.exe tại: ${this.config.serverBinaryPath}`;
      this.setState({ status: 'error', port: this.config.port, lastError: msg });
      throw new Error(msg);
    }

    if (!existsSync(this.config.modelPath)) {
      const msg = `Không tìm thấy file model GGUF tại: ${this.config.modelPath}`;
      this.setState({ status: 'error', port: this.config.port, lastError: msg });
      throw new Error(msg);
    }

    this.stopping = false;
    this.setState({
      status: 'starting',
      port: this.config.port,
      lastError: undefined
    });

    const args = [
      '--model',
      this.config.modelPath,
      '--host',
      '127.0.0.1',
      '--port',
      String(this.config.port),
      '--ctx-size',
      String(this.config.contextSize),
      '--parallel',
      '1',
      '--gpu-layers',
      String(this.config.gpuLayers),
      '--flash-attn',
      'on',
      '--cache-type-k',
      'q8_0',
      '--cache-type-v',
      'q8_0',
      this.config.promptCaching ? '--cache-prompt' : '--no-cache-prompt'
    ];

    const child = spawn(this.config.serverBinaryPath, args, {
      cwd: dirname(this.config.serverBinaryPath),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.proc = child;

    let recentStderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8');
      recentStderr = (recentStderr + line).slice(-1500);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8');
      recentStderr = (recentStderr + line).slice(-1500);
    });

    child.on('exit', (code, signal) => {
      const expected = this.stopping;
      this.proc = null;
      if (!expected) {
        const msg = `llama-server thoát bất ngờ (code=${code}, signal=${signal})${
          recentStderr ? `: ${recentStderr.trim().split(/\r?\n/).slice(-2).join(' | ')}` : ''
        }`;
        this.setState({
          status: 'error',
          port: this.config.port,
          lastError: msg
        });
      }
    });

    await this.waitForHealth(child);
    if (this.config.promptCaching) {
      await this.warmupSystemPromptPrefix();
    }

    this.setState({
      status: 'ready',
      port: this.config.port,
      lastError: undefined
    });
  }

  private async waitForHealth(child: ChildProcessByStdio<null, Readable, Readable>): Promise<void> {
    const deadline = Date.now() + 45_000;
    const healthUrl = `http://127.0.0.1:${this.config.port}/health`;

    while (Date.now() < deadline) {
      if (this.proc !== child || child.killed) {
        throw new Error(this.state.lastError ?? 'llama-server stopped before becoming ready');
      }

      try {
        const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) });
        if (res.ok) {
          return;
        }
      } catch {
        // Server still binding/loading model; retry on next poll tick
      }

      await new Promise((r) => setTimeout(r, 250));
    }

    const timeoutMsg = 'llama-server khởi động quá thời gian (45s)';
    this.setState({ status: 'error', port: this.config.port, lastError: timeoutMsg });
    await this.stop();
    throw new Error(timeoutMsg);
  }

  /**
   * Evaluates the immutable System Prompt prefix once on slot 0 so the very first
   * in-game translation enjoys an immediate KV-cache prefix hit.
   */
  private async warmupSystemPromptPrefix(): Promise<void> {
    try {
      await fetch(`http://127.0.0.1:${this.config.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          messages: [
            { role: 'system', content: this.config.systemPrompt },
            { role: 'user', content: 'Translate to Vietnamese:\nHi' }
          ],
          max_tokens: 1,
          temperature: 0,
          stream: false,
          cache_prompt: true,
          id_slot: 0
        })
      });
    } catch (err) {
      console.warn('[LocalLlmServer] Prompt prefix warm-up failed (non-fatal):', err);
    }
  }

  private setState(next: LocalLlmRuntimeState): void {
    this.state = {
      ...this.state,
      ...next
    };
    this.emitState();
  }

  private emitState(): void {
    this.onStateChange?.({ ...this.state });
  }
}
