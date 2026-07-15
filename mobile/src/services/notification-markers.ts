import { usageSourceFingerprint, type Preferences } from '../storage/preferences';

interface MarkerDocument {
  version: 2;
  scope: string;
  markers: Record<string, boolean>;
}

export function notificationMarkerScope(preferences: Preferences): string {
  return JSON.stringify({
    source: usageSourceFingerprint(preferences),
    threshold: preferences.notifications.threshold,
  });
}

export function readNotificationMarkers(raw: string | null, preferences: Preferences): Record<string, boolean> {
  if (!raw) return {};
  try {
    const document = JSON.parse(raw) as Partial<MarkerDocument>;
    if (
      document.version !== 2 ||
      document.scope !== notificationMarkerScope(preferences) ||
      typeof document.markers !== 'object' ||
      document.markers === null ||
      Array.isArray(document.markers)
    ) return {};
    return Object.fromEntries(
      Object.entries(document.markers).filter((entry): entry is [string, boolean] => entry[1] === true),
    );
  } catch {
    return {};
  }
}

export function writeNotificationMarkers(markers: Record<string, boolean>, preferences: Preferences): string {
  const document: MarkerDocument = {
    version: 2,
    scope: notificationMarkerScope(preferences),
    markers,
  };
  return JSON.stringify(document);
}
