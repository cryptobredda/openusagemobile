import AsyncStorage from '@react-native-async-storage/async-storage';

export type ProviderSource = 'openrouter' | 'zai' | 'bridge';

export interface Preferences {
  version: 1;
  demoMode: boolean;
  enabled: Record<ProviderSource, boolean>;
  bridgeBaseUrl: string;
  refreshMinutes: 5 | 15 | 30;
  notifications: {
    enabled: boolean;
    threshold: 50 | 70 | 80 | 90;
  };
}

export const DEFAULT_PREFERENCES: Preferences = {
  version: 1,
  demoMode: true,
  enabled: { openrouter: false, zai: false, bridge: false },
  bridgeBaseUrl: '',
  refreshMinutes: 15,
  notifications: { enabled: false, threshold: 80 },
};

const PREFERENCES_KEY = 'pulsequota.preferences.v1';
let preferenceMutationRevision = 0;
let preferenceMutationQueue: Promise<void> = Promise.resolve();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const booleanOr = (value: unknown, fallback: boolean) =>
  typeof value === 'boolean' ? value : fallback;

export async function loadPreferences(): Promise<Preferences> {
  try {
    const raw = await AsyncStorage.getItem(PREFERENCES_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) return DEFAULT_PREFERENCES;
    const value = parsed;
    const enabled = isRecord(value.enabled) ? value.enabled : {};
    const notifications = isRecord(value.notifications) ? value.notifications : {};
    const refreshMinutes = [5, 15, 30].includes(typeof value.refreshMinutes === 'number' ? value.refreshMinutes : 0)
      ? (value.refreshMinutes as Preferences['refreshMinutes'])
      : DEFAULT_PREFERENCES.refreshMinutes;
    const threshold = [50, 70, 80, 90].includes(typeof notifications.threshold === 'number' ? notifications.threshold : 0)
      ? (notifications.threshold as Preferences['notifications']['threshold'])
      : DEFAULT_PREFERENCES.notifications.threshold;
    return {
      version: 1,
      demoMode: booleanOr(value.demoMode, DEFAULT_PREFERENCES.demoMode),
      enabled: {
        openrouter: booleanOr(enabled.openrouter, false),
        zai: booleanOr(enabled.zai, false),
        bridge: booleanOr(enabled.bridge, false),
      },
      bridgeBaseUrl: typeof value.bridgeBaseUrl === 'string' ? value.bridgeBaseUrl : '',
      refreshMinutes,
      notifications: { enabled: booleanOr(notifications.enabled, false), threshold },
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export async function savePreferences(preferences: Preferences): Promise<void> {
  const revision = ++preferenceMutationRevision;
  const serialized = JSON.stringify(preferences);
  const mutation = preferenceMutationQueue
    .catch(() => undefined)
    .then(async () => {
      if (revision !== preferenceMutationRevision) return;
      await AsyncStorage.setItem(PREFERENCES_KEY, serialized);
    });
  preferenceMutationQueue = mutation;
  await mutation;
}

/** Non-secret identity used to prevent cached data crossing source/account endpoints. */
export function usageSourceFingerprint(preferences: Preferences): string {
  return JSON.stringify({
    bridge: preferences.enabled.bridge
      ? preferences.bridgeBaseUrl.trim().replace(/\/+$/, '')
      : false,
    openrouter: preferences.enabled.openrouter,
    zai: preferences.enabled.zai,
  });
}
