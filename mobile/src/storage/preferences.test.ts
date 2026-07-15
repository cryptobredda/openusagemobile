import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: storage,
}));

import { DEFAULT_PREFERENCES, loadPreferences } from './preferences';

describe('preference storage validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects truthy non-booleans instead of enabling source or security settings', async () => {
    storage.getItem.mockResolvedValue(JSON.stringify({
      version: 1,
      demoMode: 'false',
      enabled: { openrouter: 'yes', zai: 1, bridge: true },
      bridgeBaseUrl: 'https://bridge.example',
      refreshMinutes: 15,
      notifications: { enabled: 'yes', threshold: 90 },
    }));

    await expect(loadPreferences()).resolves.toEqual({
      ...DEFAULT_PREFERENCES,
      enabled: { openrouter: false, zai: false, bridge: true },
      bridgeBaseUrl: 'https://bridge.example',
      refreshMinutes: 15,
      notifications: { enabled: false, threshold: 90 },
    });
  });

  it('falls back to safe defaults for an unsupported document version', async () => {
    storage.getItem.mockResolvedValue(JSON.stringify({ version: 2, demoMode: false }));
    await expect(loadPreferences()).resolves.toBe(DEFAULT_PREFERENCES);
  });
});
