export const CACHE_PERSISTENCE_ISSUE =
  'Live reading updated, but it could not be saved for offline use on this device.';

export const REFRESH_FAILURE_ISSUE =
  'Refresh could not complete. Any last-good readings remain unchanged.';

/** Turns cache persistence into a visible warning without rejecting a successful live refresh. */
export async function persistLiveReading(persist: () => Promise<void>): Promise<string | null> {
  try {
    await persist();
    return null;
  } catch {
    return CACHE_PERSISTENCE_ISSUE;
  }
}
