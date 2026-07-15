import type { LimitsError, LimitsProvider } from '../model/limits';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AdapterResult {
  /** True when the source request completed and its provider set is authoritative, even when empty. */
  ok: boolean;
  providers: Record<string, LimitsProvider>;
  errors: LimitsError[];
}

export interface AdapterOptions {
  fetcher?: FetchLike;
  now?: () => Date;
  timeoutMs?: number;
}

export class AdapterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AdapterError';
  }
}
