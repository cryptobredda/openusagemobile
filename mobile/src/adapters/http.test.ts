import { describe, expect, it, vi } from 'vitest';
import { getJson, MAX_JSON_RESPONSE_BYTES } from './http';

describe('bounded JSON transport', () => {
  it('forbids redirects so authorization headers cannot follow to another origin', async () => {
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => new Response('{"ok":true}', {
      headers: { 'Content-Type': 'application/json' },
    }));

    await expect(getJson('https://provider.example/usage', { Authorization: 'Bearer test' }, fetcher))
      .resolves.toEqual({ ok: true });
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
  });

  it('rejects an oversized declared response before parsing it', async () => {
    const fetcher = vi.fn(async () => new Response('{"ok":true}', {
      headers: { 'Content-Length': String(MAX_JSON_RESPONSE_BYTES + 1) },
    }));

    await expect(getJson('https://provider.example/usage', {}, fetcher))
      .rejects.toThrow('The service response exceeded the 4 MiB safety limit.');
  });

  it('stops a streamed response that crosses the byte limit without Content-Length', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_JSON_RESPONSE_BYTES + 1));
        controller.close();
      },
    });
    const fetcher = vi.fn(async () => new Response(body));

    await expect(getJson('https://provider.example/usage', {}, fetcher))
      .rejects.toThrow('The service response exceeded the 4 MiB safety limit.');
  });

  it('fails without allocating response.text when a transport cannot stream safely', async () => {
    const text = vi.fn(async () => '{"ok":true}');
    const response = {
      body: null,
      headers: new Headers(),
      ok: true,
      redirected: false,
      status: 200,
      text,
    } as unknown as Response;

    await expect(getJson('https://provider.example/usage', {}, vi.fn(async () => response)))
      .rejects.toThrow('The service response could not be read within the 4 MiB safety limit.');
    expect(text).not.toHaveBeenCalled();
  });
});
