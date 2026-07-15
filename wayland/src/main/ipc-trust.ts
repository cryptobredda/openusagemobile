export const UNTRUSTED_IPC_ERROR = 'Untrusted IPC sender.'

export interface RendererFrameLike {
  readonly url: string
}

export interface RendererWebContentsLike {
  readonly mainFrame: RendererFrameLike
}

export interface RendererInvokeEventLike {
  readonly sender: RendererWebContentsLike
  readonly senderFrame: RendererFrameLike | null
}

/** Matches the one renderer document loaded by PulseQuota, including query and fragment state. */
export function isTrustedRendererURL(raw: string, expectedRaw: string): boolean {
  try {
    const candidate = new URL(raw)
    const expected = new URL(expectedRaw)
    return candidate.protocol === expected.protocol &&
      candidate.origin === expected.origin &&
      candidate.username === expected.username &&
      candidate.password === expected.password &&
      candidate.hostname === expected.hostname &&
      candidate.port === expected.port &&
      normalizePath(candidate.pathname) === normalizePath(expected.pathname) &&
      candidate.search === expected.search &&
      candidate.hash === expected.hash
  } catch {
    return false
  }
}

/** Rejects other webContents and same-URL subframes by exact main-frame object identity. */
export function isTrustedMainFrameEvent(
  event: RendererInvokeEventLike,
  expectedContents: RendererWebContentsLike,
  expectedURL: string
): boolean {
  return event.sender === expectedContents &&
    event.senderFrame !== null &&
    event.senderFrame === expectedContents.mainFrame &&
    isTrustedRendererURL(event.senderFrame.url, expectedURL)
}

function normalizePath(value: string): string {
  return value.length > 1 ? value.replace(/\/+$/, '') : value
}
