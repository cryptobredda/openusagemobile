import { describe, expect, it } from 'vitest'
import {
  isTrustedMainFrameEvent,
  isTrustedRendererURL,
  UNTRUSTED_IPC_ERROR,
  type RendererFrameLike,
  type RendererInvokeEventLike,
  type RendererWebContentsLike
} from '../src/main/ipc-trust.js'

const expectedURL = 'file:///opt/pulsequota/out/renderer/index.html'

function fixture(url = expectedURL): {
  event: RendererInvokeEventLike
  frame: RendererFrameLike
  contents: RendererWebContentsLike
} {
  const frame = { url }
  const contents = { mainFrame: frame }
  return { event: { sender: contents, senderFrame: frame }, frame, contents }
}

describe('renderer IPC trust', () => {
  it('accepts only the exact owning main-frame object at the expected URL', () => {
    const { event, contents } = fixture()
    expect(isTrustedMainFrameEvent(event, contents, expectedURL)).toBe(true)
  })

  it('rejects a same-URL subframe by object identity', () => {
    const { event, contents } = fixture()
    const sameURLSubframe = { url: expectedURL }
    expect(isTrustedMainFrameEvent({ ...event, senderFrame: sameURLSubframe }, contents, expectedURL)).toBe(false)
  })

  it('rejects another webContents even when its document URL matches', () => {
    const trusted = fixture()
    const other = fixture()
    expect(isTrustedMainFrameEvent(other.event, trusted.contents, expectedURL)).toBe(false)
  })

  it('rejects query, fragment, path and malformed URL changes', () => {
    expect(isTrustedRendererURL(`${expectedURL}?untrusted=1`, expectedURL)).toBe(false)
    expect(isTrustedRendererURL(`${expectedURL}#subdocument`, expectedURL)).toBe(false)
    expect(isTrustedRendererURL('file:///opt/pulsequota/out/renderer/other.html', expectedURL)).toBe(false)
    expect(isTrustedRendererURL('not a URL', expectedURL)).toBe(false)
  })

  it('uses a static rejection message', () => {
    expect(UNTRUSTED_IPC_ERROR).toBe('Untrusted IPC sender.')
  })
})
