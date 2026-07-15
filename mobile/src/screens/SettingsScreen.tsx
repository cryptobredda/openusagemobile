import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { BrandHeader } from '../components/AppChrome';
import { requestNotificationAccess } from '../services/notifications';
import { clearUsageCache } from '../storage/cache';
import type { Preferences } from '../storage/preferences';
import { clearAllSecrets } from '../storage/secrets';
import { colors, fonts } from '../theme';

interface Props {
  preferences: Preferences;
  onChange: (preferences: Preferences) => void;
  onCacheClearStarted: () => void;
  onCacheClearFinished: () => void;
  onCredentialsCleared: () => Promise<void>;
}

const refreshOptions: Preferences['refreshMinutes'][] = [5, 15, 30];
const thresholds: Preferences['notifications']['threshold'][] = [50, 70, 80, 90];

export function SettingsScreen({ preferences, onChange, onCacheClearStarted, onCacheClearFinished, onCredentialsCleared }: Props) {
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);
  const [busyAction, setBusyAction] = useState<'cache' | 'credentials' | null>(null);

  const showNotice = (message: string, error = false) => setNotice({ message, error });

  const toggleNotifications = async (enabled: boolean) => {
    if (!enabled) {
      onChange({ ...preferences, notifications: { ...preferences.notifications, enabled: false } });
      return;
    }
    const granted = await requestNotificationAccess().catch(() => false);
    if (!granted) {
      showNotice(Platform.OS === 'web' ? 'Quota notifications are available in the iOS and Android apps.' : 'Notification permission was not granted.', true);
      return;
    }
    showNotice('Quota alerts are ready.');
    onChange({ ...preferences, notifications: { ...preferences.notifications, enabled: true } });
  };

  const clearCredentials = () => {
    const remove = async () => {
      if (busyAction) return;
      setBusyAction('credentials');
      setNotice(null);
      let credentialFailure = false;
      try {
        await clearAllSecrets();
      } catch {
        credentialFailure = true;
      }
      let derivedStateFailure = false;
      try {
        await onCredentialsCleared();
      } catch {
        derivedStateFailure = true;
      }
      if (!credentialFailure && !derivedStateFailure) {
        showNotice('All credentials and cached readings were removed.');
      } else if (credentialFailure && derivedStateFailure) {
        showNotice('Credential removal and local-state cleanup could not be fully completed.', true);
      } else if (credentialFailure) {
        showNotice('Cached readings were cleared, but some credentials may still be stored.', true);
      } else {
        showNotice('Credentials were removed, but prior cached or alert state could not be fully cleared.', true);
      }
      setBusyAction(null);
    };
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.('Remove all provider keys and the bridge token from this browser session?')) void remove();
      return;
    }
    Alert.alert('Remove all credentials?', 'Provider keys and the bridge token will be removed from this device.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void remove(),
      },
    ]);
  };

  const clearCache = async () => {
    if (busyAction) return;
    setBusyAction('cache');
    setNotice(null);
    onCacheClearStarted();
    try {
      await clearUsageCache();
      showNotice('Cached quota snapshots cleared.');
    } catch {
      showNotice('Cached quota snapshots could not be cleared from device storage.', true);
    } finally {
      onCacheClearFinished();
      setBusyAction(null);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BrandHeader demo={preferences.demoMode} />
      <View style={styles.titleBlock}>
        <Text style={styles.kicker}>03 / SETTINGS</Text>
        <Text style={styles.title}>Tune your{`\n`}quota radar.</Text>
      </View>

      {notice ? (
        <View style={[styles.notice, notice.error && styles.noticeError]} accessibilityRole="alert">
          <Ionicons name={notice.error ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={18} color={notice.error ? colors.danger : colors.signal} />
          <Text style={styles.noticeText}>{notice.message}</Text>
          <Pressable onPress={() => setNotice(null)} accessibilityLabel="Dismiss notice" hitSlop={8}>
            <Ionicons name="close" size={17} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}

      <View style={styles.settingCard}>
        <View style={styles.cardHeader}>
          <View style={styles.cardIcon}><Ionicons name="refresh-outline" size={20} color={colors.signal} /></View>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>Background cadence</Text>
            <Text style={styles.cardDescription}>Refresh while the app is open. Pull down any time for an immediate reading.</Text>
          </View>
        </View>
        <View style={styles.segmented}>
          {refreshOptions.map((minutes) => {
            const selected = preferences.refreshMinutes === minutes;
            return (
              <Pressable
                key={minutes}
                onPress={() => onChange({ ...preferences, refreshMinutes: minutes })}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                style={({ pressed }) => [styles.segment, selected && styles.segmentActive, pressed && styles.pressed]}
              >
                <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>{minutes} MIN</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.settingCard}>
        <View style={styles.cardHeader}>
          <View style={styles.cardIcon}><Ionicons name="notifications-outline" size={20} color={colors.amber} /></View>
          <View style={styles.cardCopy}>
            <Text style={styles.cardTitle}>Threshold alerts</Text>
            <Text style={styles.cardDescription}>Notify once when a bounded meter crosses your chosen level.</Text>
          </View>
          <Switch
            value={preferences.notifications.enabled}
            onValueChange={(enabled) => void toggleNotifications(enabled)}
            accessibilityLabel="Enable quota threshold notifications"
            trackColor={{ false: colors.line, true: colors.amber }}
            thumbColor={preferences.notifications.enabled ? colors.ink : colors.muted}
          />
        </View>
        <View style={styles.thresholdRow}>
          {thresholds.map((threshold) => {
            const selected = preferences.notifications.threshold === threshold;
            return (
              <Pressable
                key={threshold}
                onPress={() => onChange({
                  ...preferences,
                  notifications: { ...preferences.notifications, threshold },
                })}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                style={({ pressed }) => [styles.threshold, selected && styles.thresholdActive, pressed && styles.pressed]}
              >
                <Text style={[styles.thresholdText, selected && styles.thresholdTextActive]}>{threshold}%</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.footnote}>Alerts are checked after a successful in-app refresh; background delivery is not promised.</Text>
      </View>

      <View style={styles.sectionLabelRow}>
        <Text style={styles.sectionLabel}>PRIVACY / DATA</Text>
        <View style={styles.sectionRule} />
      </View>
      <View style={styles.actionList}>
        <Pressable
          onPress={() => void clearCache()}
          disabled={busyAction !== null}
          accessibilityRole="button"
          style={({ pressed }) => [styles.action, busyAction !== null && styles.actionDisabled, pressed && styles.pressed]}
        >
          <View style={styles.actionIcon}><Ionicons name="archive-outline" size={19} color={colors.paper} /></View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Clear cached readings</Text>
            <Text style={styles.actionDescription}>Remove last-good quota snapshots.</Text>
          </View>
          {busyAction === 'cache' ? <ActivityIndicator size="small" color={colors.signal} /> : <Ionicons name="chevron-forward" size={18} color={colors.dim} />}
        </Pressable>
        <View style={styles.actionDivider} />
        <Pressable
          onPress={clearCredentials}
          disabled={busyAction !== null}
          accessibilityRole="button"
          style={({ pressed }) => [styles.action, busyAction !== null && styles.actionDisabled, pressed && styles.pressed]}
        >
          <View style={[styles.actionIcon, { backgroundColor: '#2B1714' }]}><Ionicons name="key-outline" size={19} color={colors.danger} /></View>
          <View style={styles.actionCopy}>
            <Text style={[styles.actionTitle, { color: colors.danger }]}>Remove all credentials</Text>
            <Text style={styles.actionDescription}>Delete keys and bridge token from this device.</Text>
          </View>
          {busyAction === 'credentials' ? <ActivityIndicator size="small" color={colors.danger} /> : <Ionicons name="chevron-forward" size={18} color={colors.dim} />}
        </Pressable>
      </View>

      <View style={styles.aboutCard}>
        <View style={styles.aboutMark}><View style={styles.aboutNeedle} /></View>
        <Text style={styles.aboutTitle}>PulseQuota Mobile</Text>
        <Text style={styles.aboutVersion}>VERSION 0.1.0 / LIMITS V1</Text>
        <Text style={styles.aboutBody}>
          An independent, unofficial compatible client maintained as a separate fork. Not affiliated with or endorsed by OpenUsage or its maintainers.
        </Text>
        <Pressable
          onPress={() => void Linking.openURL('https://github.com/robinebers/openusage').catch(() => {
            showNotice('The upstream project page could not be opened.', true);
          })}
          accessibilityRole="link"
          style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}
        >
          <Text style={styles.linkText}>View upstream OpenUsage</Text>
          <Ionicons name="open-outline" size={15} color={colors.signal} />
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 130, gap: 20 },
  titleBlock: { marginTop: 10, gap: 7 },
  kicker: { color: colors.signal, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.7 },
  title: { color: colors.paper, fontFamily: fonts.display, fontSize: 42, lineHeight: 43, letterSpacing: -1.1 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: '#161E13', borderWidth: 1, borderColor: '#2D3D25', padding: 13, borderRadius: 15 },
  noticeError: { backgroundColor: '#211513', borderColor: '#56332C' },
  noticeText: { flex: 1, color: colors.paper, fontFamily: fonts.body, fontSize: 12 },
  settingCard: { padding: 17, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, gap: 17 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  cardIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  cardCopy: { flex: 1 },
  cardTitle: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 15 },
  cardDescription: { color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 17, marginTop: 3 },
  segmented: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: '#0D100E', borderWidth: 1, borderColor: colors.softLine, gap: 3 },
  segment: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: colors.signal },
  segmentText: { color: colors.muted, fontFamily: fonts.mono, fontSize: 9 },
  segmentTextActive: { color: colors.ink },
  thresholdRow: { flexDirection: 'row', gap: 8 },
  threshold: { flex: 1, minHeight: 42, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  thresholdActive: { borderColor: colors.amber, backgroundColor: '#2A2115' },
  thresholdText: { color: colors.muted, fontFamily: fonts.mono, fontSize: 11 },
  thresholdTextActive: { color: colors.amber },
  footnote: { color: colors.dim, fontFamily: fonts.body, fontSize: 10, lineHeight: 15 },
  sectionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  sectionLabel: { color: colors.muted, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.5 },
  sectionRule: { flex: 1, height: 1, backgroundColor: colors.line },
  actionList: { borderRadius: 21, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 15 },
  actionDisabled: { opacity: 0.55 },
  actionIcon: { width: 39, height: 39, borderRadius: 13, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  actionCopy: { flex: 1 },
  actionTitle: { color: colors.paper, fontFamily: fonts.bodyMedium, fontSize: 14 },
  actionDescription: { color: colors.muted, fontFamily: fonts.body, fontSize: 11, marginTop: 2 },
  actionDivider: { height: 1, backgroundColor: colors.softLine, marginLeft: 66 },
  aboutCard: { alignItems: 'center', padding: 24, borderRadius: 24, backgroundColor: '#111511', borderWidth: 1, borderColor: colors.line },
  aboutMark: { width: 52, height: 52, borderRadius: 26, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-14deg' }] },
  aboutNeedle: { width: 3, height: 29, backgroundColor: colors.signal, borderRadius: 2 },
  aboutTitle: { color: colors.paper, fontFamily: fonts.display, fontSize: 27, marginTop: 12 },
  aboutVersion: { color: colors.dim, fontFamily: fonts.mono, fontSize: 8, letterSpacing: 1.3, marginTop: 2 },
  aboutBody: { color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 18, textAlign: 'center', maxWidth: 310, marginTop: 13 },
  linkButton: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 16 },
  linkText: { color: colors.signal, fontFamily: fonts.bodyMedium, fontSize: 12 },
  pressed: { opacity: 0.72 },
});
