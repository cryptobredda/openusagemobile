export type ErrorReporter = (message: string | null) => void

export type SafeActionResult<T> =
  | { ok: true; value: T }
  | { ok: false }

/**
 * Settles a privileged renderer action without allowing an IPC rejection to escape an event
 * handler. Callers provide a fixed, public message so Electron wrappers, filesystem paths and
 * credential fragments from an unexpected rejection can never be rendered.
 */
export async function runSafeAction<T>(
  operation: () => Promise<T>,
  failureMessage: string,
  reportError: ErrorReporter
): Promise<SafeActionResult<T>> {
  reportError(null)
  try {
    return { ok: true, value: await operation() }
  } catch {
    reportError(failureMessage)
    return { ok: false }
  }
}
