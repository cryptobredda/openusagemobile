import { describe, expect, it } from 'vitest'
import { bridgeEndpointURLs } from '../src/renderer/src/bridge-endpoints.js'

describe('bridge endpoint presentation', () => {
  it('retains every detected address in stable order with an exact limits path', () => {
    expect(bridgeEndpointURLs({
      url: 'http://10.0.0.8:6736',
      urls: ['http://10.0.0.8:6736', 'http://192.168.50.24:6736']
    })).toEqual([
      'http://10.0.0.8:6736/v1/limits',
      'http://192.168.50.24:6736/v1/limits'
    ])
  })

  it('deduplicates origins and retains a legacy primary URL fallback', () => {
    expect(bridgeEndpointURLs({
      url: 'http://127.0.0.1:6736',
      urls: ['http://[fd12:3456::8]:6736', 'http://[fd12:3456::8]:6736']
    })).toEqual(['http://[fd12:3456::8]:6736/v1/limits'])
    expect(bridgeEndpointURLs({ url: 'http://127.0.0.1:6736', urls: [] }))
      .toEqual(['http://127.0.0.1:6736/v1/limits'])
    expect(bridgeEndpointURLs({ url: null, urls: [] })).toEqual([])
  })
})
