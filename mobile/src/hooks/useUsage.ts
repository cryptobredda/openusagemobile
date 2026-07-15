import { useCallback, useEffect, useRef, useState } from 'react';
import type { LimitsEnvelope } from '../model/limits';
import { checkThresholdNotifications } from '../services/notifications';
import { RefreshCoordinator } from '../services/refresh-coordinator';
import { persistLiveReading, REFRESH_FAILURE_ISSUE } from '../services/refresh-state';
import { createDemoEnvelope, refreshUsage } from '../services/usage';
import { loadCachedEnvelope, saveCachedEnvelope } from '../storage/cache';
import { usageSourceFingerprint, type Preferences } from '../storage/preferences';

export interface UsageState {
  envelope: LimitsEnvelope | null;
  initialLoading: boolean;
  refreshing: boolean;
  issue: string | null;
  refresh: () => Promise<void>;
  beginCleanup: () => void;
  endCleanup: () => void;
  reset: () => void;
}

export function useUsage(preferences: Preferences | null): UsageState {
  const [envelope, setEnvelope] = useState<LimitsEnvelope | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const envelopeRef = useRef<LimitsEnvelope | null>(null);
  const preferencesRef = useRef(preferences);
  const refreshCoordinatorRef = useRef(new RefreshCoordinator());
  const bootstrappedRef = useRef(false);
  const sourceKeyRef = useRef('');
  envelopeRef.current = envelope;
  preferencesRef.current = preferences;

  const refresh = useCallback(async () => {
    const currentPreferences = preferencesRef.current;
    if (!currentPreferences) return;
    const generation = refreshCoordinatorRef.current.startRefresh();
    if (generation === null) return;
    setRefreshing(true);
    try {
      const next = await refreshUsage(currentPreferences, envelopeRef.current ?? undefined);
      if (!refreshCoordinatorRef.current.isCurrent(generation)) return;
      const fingerprint = usageSourceFingerprint(currentPreferences);
      envelopeRef.current = next;
      setEnvelope(next);
      setIssue(null);
      if (!currentPreferences.demoMode) {
        void checkThresholdNotifications(
          next,
          currentPreferences,
          () => refreshCoordinatorRef.current.isCurrent(generation),
        ).catch(() => undefined);
        const persistenceIssue = await persistLiveReading(() => saveCachedEnvelope(next, fingerprint));
        if (refreshCoordinatorRef.current.isCurrent(generation)) setIssue(persistenceIssue);
      }
    } catch {
      if (refreshCoordinatorRef.current.isCurrent(generation)) setIssue(REFRESH_FAILURE_ISSUE);
    } finally {
      if (refreshCoordinatorRef.current.isCurrent(generation)) {
        setRefreshing(false);
        setInitialLoading(false);
      }
    }
  }, []);

  const reset = useCallback(() => {
    refreshCoordinatorRef.current.invalidate();
    envelopeRef.current = null;
    setEnvelope(null);
    setIssue(null);
    setRefreshing(false);
    setInitialLoading(false);
  }, []);

  const beginCleanup = useCallback(() => {
    refreshCoordinatorRef.current.beginCleanup(() => {
      envelopeRef.current = null;
      setEnvelope(null);
      setIssue(null);
      setRefreshing(false);
      setInitialLoading(false);
    });
  }, []);

  const endCleanup = useCallback(() => {
    refreshCoordinatorRef.current.endCleanup();
  }, []);

  const sourceKey = preferences
    ? JSON.stringify({
        demoMode: preferences.demoMode,
        fingerprint: usageSourceFingerprint(preferences),
      })
    : '';

  useEffect(() => {
    if (!preferences) return;
    let alive = true;
    void (async () => {
      const generation = refreshCoordinatorRef.current.invalidate();
      const sourceChanged = sourceKeyRef.current !== '' && sourceKeyRef.current !== sourceKey;
      sourceKeyRef.current = sourceKey;
      if (sourceChanged) {
        envelopeRef.current = null;
        setEnvelope(null);
        setIssue(null);
        setInitialLoading(true);
      }
      if (!bootstrappedRef.current || sourceChanged) {
        bootstrappedRef.current = true;
        const cached = preferences.demoMode
          ? createDemoEnvelope()
          : await loadCachedEnvelope(usageSourceFingerprint(preferences));
        if (alive && refreshCoordinatorRef.current.isCurrent(generation) && cached) {
          envelopeRef.current = cached;
          setEnvelope(cached);
          setInitialLoading(false);
        }
      }
      if (alive) await refresh();
    })();
    return () => {
      alive = false;
      refreshCoordinatorRef.current.invalidate();
    };
    // Only source changes trigger an immediate refresh; cadence/alert preferences do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, refresh]);

  useEffect(() => {
    if (!preferences) return;
    const interval = setInterval(() => void refresh(), preferences.refreshMinutes * 60_000);
    return () => clearInterval(interval);
  }, [preferences?.refreshMinutes, refresh]);

  return { envelope, initialLoading, refreshing, issue, refresh, beginCleanup, endCleanup, reset };
}
