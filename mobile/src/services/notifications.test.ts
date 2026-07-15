import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consumptionResource, makeProvider, type LimitsEnvelope } from '../model/limits';
import { DEFAULT_PREFERENCES } from '../storage/preferences';

const mocks = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  getPermissionsAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
  setNotificationHandler: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({ default: mocks }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: mocks.getPermissionsAsync,
  scheduleNotificationAsync: mocks.scheduleNotificationAsync,
  setNotificationHandler: mocks.setNotificationHandler,
}));

import { checkThresholdNotifications, clearNotificationMarkers } from './notifications';

describe('notification marker mutation ordering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not evaluate thresholds when a refresh contains source errors', async () => {
    const now = new Date('2026-07-14T12:00:00Z');
    const envelope: LimitsEnvelope = {
      schema: 'openusage.limits.v1',
      generatedAt: now.toISOString(),
      providers: {
        openrouter: makeProvider('OpenRouter', { credits: consumptionResource('usd', 9, 10) }, now),
      },
      errors: [{ providerId: 'bridge', message: 'Desktop bridge unavailable.' }],
    };

    await checkThresholdNotifications(envelope, {
      ...DEFAULT_PREFERENCES,
      notifications: { enabled: true, threshold: 80 },
    });

    expect(mocks.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.getItem).not.toHaveBeenCalled();
    expect(mocks.setItem).not.toHaveBeenCalled();
    expect(mocks.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('does not evaluate thresholds from stale providers', async () => {
    const now = new Date('2026-07-14T12:00:00Z');
    const provider = makeProvider('OpenRouter', { credits: consumptionResource('usd', 9, 10) }, now);
    const envelope: LimitsEnvelope = {
      schema: 'openusage.limits.v1',
      generatedAt: now.toISOString(),
      providers: { openrouter: { ...provider, stale: true } },
      errors: [],
    };

    await checkThresholdNotifications(envelope, {
      ...DEFAULT_PREFERENCES,
      notifications: { enabled: true, threshold: 80 },
    });

    expect(mocks.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('evaluates only fresh providers in an otherwise successful refresh', async () => {
    mocks.getPermissionsAsync.mockResolvedValue({ granted: true });
    mocks.getItem.mockResolvedValue(null);
    mocks.setItem.mockResolvedValue(undefined);
    mocks.scheduleNotificationAsync.mockResolvedValue('notification-id');
    const now = new Date('2026-07-14T12:00:00Z');
    const fresh = makeProvider('OpenRouter', { credits: consumptionResource('usd', 9, 10) }, now);
    const stale = makeProvider('Z.ai', { credits: consumptionResource('usd', 9, 10) }, now);
    const envelope: LimitsEnvelope = {
      schema: 'openusage.limits.v1',
      generatedAt: now.toISOString(),
      providers: { openrouter: fresh, zai: { ...stale, stale: true } },
      errors: [],
    };

    await checkThresholdNotifications(envelope, {
      ...DEFAULT_PREFERENCES,
      notifications: { enabled: true, threshold: 80 },
    });

    expect(mocks.scheduleNotificationAsync).toHaveBeenCalledOnce();
    expect(mocks.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.objectContaining({ data: { providerId: 'openrouter', resourceId: 'credits' } }),
    }));
  });

  it('prevents an old credential refresh from scheduling or rewriting markers after a clear begins', async () => {
    let releaseRead: ((value: string | null) => void) | undefined;
    mocks.getPermissionsAsync.mockResolvedValue({ granted: true });
    mocks.getItem.mockImplementation(() => new Promise<string | null>((resolve) => {
      releaseRead = resolve;
    }));
    mocks.setItem.mockResolvedValue(undefined);
    mocks.removeItem.mockResolvedValue(undefined);
    mocks.scheduleNotificationAsync.mockResolvedValue('notification-id');

    const now = new Date('2026-07-14T12:00:00Z');
    const envelope: LimitsEnvelope = {
      schema: 'openusage.limits.v1',
      generatedAt: now.toISOString(),
      providers: {
        openrouter: makeProvider('OpenRouter', { credits: consumptionResource('usd', 9, 10) }, now),
      },
      errors: [],
    };
    const preferences = {
      ...DEFAULT_PREFERENCES,
      demoMode: false,
      enabled: { ...DEFAULT_PREFERENCES.enabled, openrouter: true },
      notifications: { enabled: true, threshold: 80 as const },
    };

    const check = checkThresholdNotifications(envelope, preferences);
    await vi.waitFor(() => expect(mocks.getItem).toHaveBeenCalledOnce());
    const clear = clearNotificationMarkers();
    releaseRead?.(null);
    await Promise.all([check, clear]);

    expect(mocks.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.setItem).not.toHaveBeenCalled();
    expect(mocks.removeItem).toHaveBeenCalledOnce();
  });
});
