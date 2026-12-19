import type { ProviderId } from '@shared/types/translation';

export type TranslatorFailureKind =
  | 'rate_limit'
  | 'auth_or_quota'
  | 'timeout'
  | 'aborted'
  | 'network'
  | 'server'
  | 'invalid_response';

export class TranslatorProviderError extends Error {
  readonly provider: ProviderId;
  readonly kind: TranslatorFailureKind;
  readonly statusCode?: number;

  constructor(
    provider: ProviderId,
    kind: TranslatorFailureKind,
    message: string,
    statusCode?: number
  ) {
    super(message);
    this.name = 'TranslatorProviderError';
    this.provider = provider;
    this.kind = kind;
    this.statusCode = statusCode;
  }

  get shouldTriggerCooldown(): boolean {
    return (
      this.kind === 'rate_limit' ||
      this.kind === 'auth_or_quota' ||
      this.kind === 'timeout' ||
      this.kind === 'server' ||
      this.kind === 'network'
    );
  }
}

export function combineAbortSignals(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; wasTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason ?? new Error('Request aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };
}
