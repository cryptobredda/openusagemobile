import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { IBMPlexMono_500Medium } from '@expo-google-fonts/ibm-plex-mono/500Medium';
import { Newsreader_600SemiBold } from '@expo-google-fonts/newsreader/600SemiBold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { TabBar, type TabId } from './src/components/AppChrome';
import { useUsage } from './src/hooks/useUsage';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { clearNotificationMarkers } from './src/services/notifications';
import { clearUsageCache } from './src/storage/cache';
import { loadPreferences, savePreferences, type Preferences } from './src/storage/preferences';
import { colors, fonts } from './src/theme';

export default function App() {
  const [fontsLoaded] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    IBMPlexMono_500Medium,
    Newsreader_600SemiBold,
  });
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [preferenceIssue, setPreferenceIssue] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const preferenceSaveGeneration = useRef(0);
  const { width } = useWindowDimensions();
  const usage = useUsage(preferences);

  const clearCredentialDerivedState = async () => {
    usage.beginCleanup();
    try {
      const removals = await Promise.allSettled([clearUsageCache(), clearNotificationMarkers()]);
      return removals.some((result) => result.status === 'rejected');
    } finally {
      usage.endCleanup();
    }
  };

  useEffect(() => {
    void loadPreferences().then(setPreferences);
  }, []);

  const updatePreferences = (next: Preferences) => {
    setPreferences(next);
    const generation = ++preferenceSaveGeneration.current;
    void (async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await savePreferences(next);
          if (generation === preferenceSaveGeneration.current) setPreferenceIssue(null);
          return;
        } catch {
          if (generation !== preferenceSaveGeneration.current) return;
        }
      }
      if (generation === preferenceSaveGeneration.current) {
        setPreferenceIssue('Settings changed for this session, but device storage could not save them.');
      }
    })();
  };

  if (!fontsLoaded || !preferences) {
    return (
      <SafeAreaView style={styles.loading}>
        <StatusBar style="light" />
        <View style={styles.loadingMark}><View style={styles.loadingNeedle} /></View>
        <Text style={styles.loadingWord}>PulseQuota</Text>
        <ActivityIndicator color={colors.signal} style={styles.loadingSpinner} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={[styles.atmosphere, styles.noPointerEvents]}>
        <View style={styles.atmosphereLineOne} />
        <View style={styles.atmosphereLineTwo} />
      </View>
      <View style={[styles.shell, width > 760 && styles.shellWide]}>
        {preferenceIssue ? (
          <View style={styles.storageBanner} accessibilityRole="alert">
            <Text style={styles.storageBannerText}>{preferenceIssue}</Text>
          </View>
        ) : null}
        <View style={styles.screenHost}>
          {activeTab === 'dashboard' ? (
            <DashboardScreen
              envelope={usage.envelope}
              demo={preferences.demoMode}
              loading={usage.initialLoading}
              refreshing={usage.refreshing}
              issue={usage.issue}
              onRefresh={usage.refresh}
              onGoSetup={() => setActiveTab('setup')}
            />
          ) : null}
          {activeTab === 'setup' ? (
            <SetupScreen
              preferences={preferences}
              onChange={updatePreferences}
              onCredentialsChanged={async (refreshAfterChange) => {
                const cleanupIncomplete = await clearCredentialDerivedState();
                if (refreshAfterChange) await usage.refresh();
                if (cleanupIncomplete) throw new Error('Could not clear all credential-derived local state.');
              }}
            />
          ) : null}
          {activeTab === 'settings' ? (
            <SettingsScreen
              preferences={preferences}
              onChange={updatePreferences}
              onCacheClearStarted={usage.beginCleanup}
              onCacheClearFinished={usage.endCleanup}
              onCredentialsCleared={async () => {
                if (await clearCredentialDerivedState()) {
                  throw new Error('Could not clear all credential-derived local state.');
                }
              }}
            />
          ) : null}
        </View>
        <View style={styles.tabPosition}>
          <TabBar active={activeTab} onChange={setActiveTab} />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.ink },
  shell: { flex: 1, width: '100%', alignSelf: 'center', backgroundColor: colors.ink },
  shellWide: { maxWidth: 720, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.softLine },
  screenHost: { flex: 1 },
  storageBanner: { backgroundColor: '#211513', borderBottomWidth: 1, borderBottomColor: '#56332C', paddingHorizontal: 20, paddingVertical: 10 },
  storageBannerText: { color: '#D6A69F', fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  tabPosition: { position: 'absolute', left: 16, right: 16, bottom: 12 },
  atmosphere: { position: 'absolute', inset: 0, overflow: 'hidden', backgroundColor: colors.ink },
  noPointerEvents: { pointerEvents: 'none' },
  atmosphereLineOne: { position: 'absolute', width: 500, height: 1, backgroundColor: '#171B18', right: -170, top: 170, transform: [{ rotate: '-22deg' }] },
  atmosphereLineTwo: { position: 'absolute', width: 430, height: 1, backgroundColor: '#131714', left: -190, bottom: 170, transform: [{ rotate: '31deg' }] },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ink },
  loadingMark: { width: 60, height: 60, borderRadius: 30, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-14deg' }] },
  loadingNeedle: { width: 4, height: 34, borderRadius: 3, backgroundColor: colors.signal },
  loadingWord: { color: colors.paper, fontFamily: fonts.display, fontSize: 28, marginTop: 14 },
  loadingSpinner: { marginTop: 18 },
});
