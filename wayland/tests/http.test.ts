import { describe, expect, it, vi } from 'vitest'
import { MAX_PROVIDER_RESPONSE_BYTES, requestJson } from '../src/main/providers/http.js'
import type { FetchLike } from '../src/main/providers/types.js'

describe('bounded provider HTTP responses', () => {
  it('rejects an oversized declared response before reading its body', async () => {
    const fetcher = vi.fn<FetchLike>(async () => new Response('{}', {
      headers: { 'Content-Length': String(MAX_PROVIDER_RESPONSE_BYTES + 1) }
    }))
    await expect(requestJson(fetcher, 'https://provider.example/usage'))
      .rejects.toThrow('Provider response exceeded the safe size limit.')
  })

  it('also caps chunked streams that omit Content-Length', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_PROVIDER_RESPONSE_BYTES))
        controller.enqueue(new Uint8Array(1))
        controller.close()
      }
    })
    const fetcher = vi.fn<FetchLike>(async () => new Response(body, {
      headers: { 'Content-Type': 'application/json' }
    }))
    await expect(requestJson(fetcher, 'https://provider.example/usage'))
      .rejects.toThrow('Provider response exceeded the safe size limit.')
  })

  it('still parses a normal bounded JSON response', async () => {
    const fetcher = vi.fn<FetchLike>(async () => new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' }
    }))
    await expect(requestJson(fetcher, 'https://provider.example/usage'))
      .resolves.toMatchObject({ status: 200, body: { ok: true } })
  })
})
