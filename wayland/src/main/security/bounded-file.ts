import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'

const READ_CHUNK_BYTES = 64 * 1024

/**
 * Reads a regular file without ever asking Node to buffer more than `maximum + 1` bytes.
 * The pre-open and descriptor stats reject obvious oversized/non-file inputs; the loop remains the
 * authority if a file grows after either stat. O_NONBLOCK prevents a raced FIFO from hanging startup.
 */
export async function readBoundedTextFile(path: string, maximum: number): Promise<string | null> {
  if (!Number.isInteger(maximum) || maximum < 0) return null
  try {
    const before = await stat(path)
    if (!before.isFile() || before.size > maximum) return null
    const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.size > maximum) return null

      const chunks: Buffer[] = []
      let total = 0
      while (total <= maximum) {
        const remaining = maximum + 1 - total
        const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, remaining))
        const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null)
        if (bytesRead === 0) break
        total += bytesRead
        if (total > maximum) return null
        chunks.push(buffer.subarray(0, bytesRead))
      }
      return Buffer.concat(chunks, total).toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
