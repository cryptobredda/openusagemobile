import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES } from '../storage/preferences';
import {
  notificationMarkerScope,
  readNotificationMarkers,
  writeNotificationMarkers,
} from './notification-markers';

const preferences = {
  ...DEFAULT_PREFERENCES,
  demoMode: false,
  enabled: { ...DEFAULT_PREFERENCES.enabled, openrouter: true },
  notifications: { enabled: true, threshold: 80 as const },
};

describe('notification marker scope', () => {
  it('retains markers only for the same source fingerprint and threshold', () => {
    const raw = writeNotificationMarkers({ 'openrouter.credits': true }, preferences);
    expect(readNotificationMarkers(raw, preferences)).toEqual({ 'openrouter.credits': true });

    const changedThreshold = {
      ...preferences,
      notifications: { ...preferences.notifications, threshold: 90 as const },
    };
    expect(readNotificationMarkers(raw, changedThreshold)).toEqual({});

    const changedSource = {
      ...preferences,
      enabled: { ...preferences.enabled, zai: true },
    };
    expect(readNotificationMarkers(raw, changedSource)).toEqual({});
  });

  it('uses only non-secret preference identity in the marker scope', () => {
    expect(notificationMarkerScope(preferences)).toContain('openrouter');
    expect(notificationMarkerScope(preferences)).not.toContain('apiKey');
  });

  it('fails closed for legacy or malformed marker documents', () => {
    expect(readNotificationMarkers('{"openrouter.credits":true}', preferences)).toEqual({});
    expect(readNotificationMarkers('not-json', preferences)).toEqual({});
  });
});
