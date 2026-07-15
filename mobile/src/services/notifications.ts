import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { labelForResource, resourceUtilization, type LimitsEnvelope } from '../model/limits';
import type { Preferences } from '../storage/preferences';
import { readNotificationMarkers, writeNotificationMarkers } from './notification-markers';

const MARKERS_KEY = 'pulsequota.notification-markers.v1';
let foregroundHandlerConfigured = false;
let markerMutationRevision = 0;
let markerMutationQueue: Promise<void> = Promise.resolve();

function configureForegroundPresentation(Notifications: typeof import('expo-notifications')) {
  if (foregroundHandlerConfigured) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  foregroundHandlerConfigured = true;
}

export async function requestNotificationAccess(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const Notifications = await import('expo-notifications');
  configureForegroundPresentation(Notifications);
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('quota-alerts', {
      name: 'Quota alerts',
      importance: Notifications.AndroidImportance.DEFAULT,
      vibrationPattern: [0, 160],
      lightColor: '#B7F56A',
    });
  }
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

export async function checkThresholdNotifications(
  envelope: LimitsEnvelope,
  preferences: Preferences,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  const freshProviders = Object.entries(envelope.providers).filter(([, provider]) => !provider.stale);
  if (
    !preferences.notifications.enabled ||
    Platform.OS === 'web' ||
    envelope.errors.length > 0 ||
    freshProviders.length === 0
  ) return;
  const revision = markerMutationRevision;
  const Notifications = await import('expo-notifications');
  configureForegroundPresentation(Notifications);
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted || !isCurrent() || revision !== markerMutationRevision) return;

  const mutation = markerMutationQueue
    .catch(() => undefined)
    .then(async () => {
      if (!isCurrent() || revision !== markerMutationRevision) return;
      let markers: Record<string, boolean> = {};
      try {
        markers = readNotificationMarkers(await AsyncStorage.getItem(MARKERS_KEY), preferences);
      } catch {
        markers = {};
      }
      if (!isCurrent() || revision !== markerMutationRevision) return;
      const threshold = preferences.notifications.threshold / 100;

      for (const [providerId, provider] of freshProviders) {
        for (const [resourceId, resource] of Object.entries(provider.resources)) {
          if (!isCurrent() || revision !== markerMutationRevision) return;
          const utilization = resourceUtilization(resource);
          if (utilization === undefined) continue;
          const marker = `${providerId}.${resourceId}`;
          if (utilization >= threshold && !markers[marker]) {
            await Notifications.scheduleNotificationAsync({
              content: {
                title: `${provider.displayName} reached ${Math.round(utilization * 100)}%`,
                body: `${labelForResource(resourceId)} crossed your ${preferences.notifications.threshold}% alert.`,
                data: { providerId, resourceId },
              },
              trigger: null,
            });
            markers[marker] = true;
          } else if (utilization < Math.max(0, threshold - 0.05)) {
            delete markers[marker];
          }
        }
      }
      if (!isCurrent() || revision !== markerMutationRevision) return;
      await AsyncStorage.setItem(MARKERS_KEY, writeNotificationMarkers(markers, preferences));
    });
  markerMutationQueue = mutation;
  await mutation;
}

export async function clearNotificationMarkers(): Promise<void> {
  markerMutationRevision += 1;
  const mutation = markerMutationQueue
    .catch(() => undefined)
    .then(async () => {
      await AsyncStorage.removeItem(MARKERS_KEY);
    });
  markerMutationQueue = mutation;
  await mutation;
}
