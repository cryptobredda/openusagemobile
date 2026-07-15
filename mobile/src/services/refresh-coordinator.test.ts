import { describe, expect, it, vi } from 'vitest';
import { RefreshCoordinator } from './refresh-coordinator';

describe('refresh cleanup coordination', () => {
  it('discards last-good data synchronously and blocks refreshes until asynchronous clearing ends', async () => {
    const coordinator = new RefreshCoordinator();
    const oldRefresh = coordinator.startRefresh();
    let lastGood: string | null = 'old-account-reading';
    let finishClear: (() => void) | undefined;

    coordinator.beginCleanup(() => {
      lastGood = null;
    });
    const clearing = new Promise<void>((resolve) => {
      finishClear = resolve;
    });

    expect(lastGood).toBeNull();
    expect(oldRefresh === null ? false : coordinator.isCurrent(oldRefresh)).toBe(false);
    expect(coordinator.startRefresh()).toBeNull();
    const persistOldReading = vi.fn();
    if (coordinator.startRefresh() !== null) persistOldReading(lastGood);
    expect(persistOldReading).not.toHaveBeenCalled();

    finishClear?.();
    await clearing;
    coordinator.endCleanup();
    expect(coordinator.startRefresh()).not.toBeNull();
  });

  it('keeps refreshes blocked until nested cleanup operations both finish', () => {
    const coordinator = new RefreshCoordinator();
    coordinator.beginCleanup(() => undefined);
    coordinator.beginCleanup(() => undefined);
    coordinator.endCleanup();
    expect(coordinator.startRefresh()).toBeNull();
    coordinator.endCleanup();
    expect(coordinator.startRefresh()).not.toBeNull();
  });
});
