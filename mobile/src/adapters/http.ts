import { AdapterError, type FetchLike } from './types';
import { runtimeFetch } from './runtime-fetch';

export const MAX_JSON_RESPONSE_BYTES = 4 * 1024 * 1024;
const RESPONSE_TOO_LARGE_MESSAGE = 'The service response exceeded the 4 MiB safety limit.';
const RESPONSE_NOT_STREAMABLE_MESSAGE = 'The service response could not be read within the 4 MiB safety limit.';

async function readBoundedText(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_RESPONSE_BYTES) {
    throw new AdapterError(RESPONSE_TOO_LARGE_MESSAGE);
  }

  const reader = response.body?.getReader?.();
  if (!reader || typeof TextDecoder === 'undefined') {
    // Never fall back to response.text(): a missing or dishonest Content-Length could otherwise
    // force an unbounded allocation. Native requests use expo/fetch, which guarantees this stream.
    throw new AdapterError(RESPONSE_NOT_STREAMABLE_MESSAGE);
  }

  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > MAX_JSON_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new AdapterError(RESPONSE_TOO_LARGE_MESSAGE);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export async function getJson(
  url: string,
  headers: Record<string, string>,
  fetcher: FetchLike = runtimeFetch as FetchLike,
  timeoutMs = 15_000,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      signal: controller.signal,
      redirect: 'error',
      credentials: 'omit',
    });
    if (response.redirected) throw new AdapterError('Redirected service responses are not accepted.');
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new AdapterError('The access key was rejected. Check or rotate it.', response.status);
      }
      throw new AdapterError(`Request failed with HTTP ${response.status}.`, response.status);
    }
    if (response.status === 204) return undefined;
    try {
      return JSON.parse(await readBoundedText(response)) as unknown;
    } catch (error) {
      if (error instanceof AdapterError) throw error;
      throw new AdapterError('The service returned unreadable usage data.');
    }
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AdapterError('The request timed out.');
    }
    throw new AdapterError('Could not reach the service. Check your connection.');
  } finally {
    clearTimeout(timer);
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown refresh error.';
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
