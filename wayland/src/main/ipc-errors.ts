/** Converts an internal failure into a renderer-safe message without forwarding its cause. */
export async function safeIPC<T>(message: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch {
    // Electron forwards thrown messages to the renderer. Never forward raw filesystem, provider,
    // or secret-store errors because they can contain private paths or credential fragments.
    throw new Error(message)
  }
}
