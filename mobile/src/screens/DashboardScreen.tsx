import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BrandHeader } from '../components/AppChrome';
import { ProviderCard } from '../components/ProviderCard';
import { labelForResource, resourceUtilization, type LimitsEnvelope } from '../model/limits';
import { colors, fonts, shadows } from '../theme';

interface Props {
  envelope: LimitsEnvelope | null;
  demo: boolean;
  loading: boolean;
  refreshing: boolean;
  issue: string | null;
  onRefresh: () => Promise<void>;
  onGoSetup: () => void;
}

function lastUpdatedLabel(envelope: LimitsEnvelope | null): string {
  if (!envelope) return 'Waiting for first reading';
  const fetchedTimes = Object.values(envelope.providers)
    .map((provider) => Date.parse(provider.fetchedAt))
    .filter(Number.isFinite);
  const lastGoodAt = fetchedTimes.length ? Math.max(...fetchedTimes) : Date.parse(envelope.generatedAt);
  const seconds = Math.max(0, Math.round((Date.now() - lastGoodAt) / 1000));
  if (seconds < 10) return 'Updated just now';
  if (seconds < 60) return `Updated ${seconds}s ago`;
  if (seconds < 3_600) return `Updated ${Math.floor(seconds / 60)}m ago`;
  return `Updated ${Math.floor(seconds / 3_600)}h ago`;
}

function SignalHero({ envelope }: { envelope: LimitsEnvelope }) {
  const readings = Object.entries(envelope.providers).flatMap(([providerId, provider]) =>
    Object.entries(provider.resources).flatMap(([resourceId, resource]) => {
      const utilization = resourceUtilization(resource);
      return utilization === undefined ? [] : [{ providerId, provider, resourceId, utilization }];
    }),
  );
  readings.sort((a, b) => b.utilization - a.utilization);
  const focus = readings[0];
  const percent = Math.round((focus?.utilization ?? 0) * 100);
  const tone = percent >= 90 ? colors.danger : percent >= 70 ? colors.amber : colors.signal;

  return (
    <LinearGradient
      colors={['#1B211A', '#111411', '#0D0F0E']}
      locations={[0, 0.56, 1]}
      style={[styles.hero, shadows]}
      accessible
      accessibilityLabel={
        focus
          ? `Highest usage is ${focus.provider.displayName} ${labelForResource(focus.resourceId)} at ${percent} percent`
          : 'No bounded quota readings'
      }
    >
      <View style={styles.heroOrbOne} />
      <View style={styles.heroOrbTwo} />
      <View style={styles.heroTopline}>
        <Text style={styles.eyebrow}>QUOTA SIGNAL / HIGHEST LOAD</Text>
        <View style={styles.heroStatus}>
          <View style={[styles.heroStatusDot, { backgroundColor: tone }]} />
          <Text style={[styles.heroStatusText, { color: tone }]}>{percent >= 90 ? 'CRITICAL' : percent >= 70 ? 'WATCH' : 'CLEAR'}</Text>
        </View>
      </View>
      <View style={styles.heroReading}>
        <Text style={[styles.heroNumber, { color: tone }]}>{percent}</Text>
        <View style={styles.heroPercentBlock}>
          <Text style={[styles.heroPercent, { color: tone }]}>%</Text>
          <Text style={styles.heroUsed}>USED</Text>
        </View>
      </View>
      <View style={styles.heroFooter}>
        <View>
          <Text style={styles.heroProvider}>{focus?.provider.displayName ?? 'No active source'}</Text>
          <Text style={styles.heroResource}>{focus ? labelForResource(focus.resourceId) : 'Connect a provider'}</Text>
        </View>
        <View style={styles.heroCount}>
          <Text style={styles.heroCountNumber}>{Object.keys(envelope.providers).length}</Text>
          <Text style={styles.heroCountLabel}>SOURCES</Text>
        </View>
      </View>
    </LinearGradient>
  );
}

export function DashboardScreen({ envelope, demo, loading, refreshing, issue, onRefresh, onGoSetup }: Props) {
  const providers = envelope ? Object.entries(envelope.providers) : [];
  const errorMessages = [
    ...(issue ? [issue] : []),
    ...(envelope?.errors.map((error) => error.message) ?? []),
  ];
  const looksOffline = errorMessages.some((message) => /reach|connection|timed out|network/i.test(message));
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.signal} />}
    >
      <BrandHeader demo={demo} />
      <View style={styles.titleBlock}>
        <Text style={styles.title}>Your limits,{`\n`}at a glance.</Text>
        <View style={styles.updatedLine}>
          <View style={[styles.updatedDot, looksOffline && { backgroundColor: colors.danger }]} />
          <Text style={styles.updated}>{looksOffline ? 'Offline · showing last good data' : lastUpdatedLabel(envelope)}</Text>
        </View>
      </View>

      {loading && !envelope ? (
        <View style={styles.loadingCard}>
          <ActivityIndicator color={colors.signal} />
          <Text style={styles.loadingText}>Tuning the meters…</Text>
        </View>
      ) : envelope ? (
        <SignalHero envelope={envelope} />
      ) : null}

      {errorMessages.length ? (
        <View style={styles.errorCard} accessibilityRole="alert">
          <View style={styles.errorIcon}>
            <Ionicons name={looksOffline ? 'cloud-offline-outline' : 'warning-outline'} size={19} color={colors.danger} />
          </View>
          <View style={styles.errorCopy}>
            <Text style={styles.errorTitle}>{looksOffline ? 'Connection interrupted' : 'Refresh needs attention'}</Text>
            {errorMessages.slice(0, 3).map((message, index) => (
              <Text key={`${index}-${message}`} style={styles.errorMessage}>
                {message}
              </Text>
            ))}
          </View>
          <Pressable
            onPress={() => void onRefresh()}
            accessibilityRole="button"
            accessibilityLabel="Retry refreshing usage"
            hitSlop={10}
          >
            <Ionicons name="refresh" size={20} color={colors.paper} />
          </Pressable>
        </View>
      ) : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>LIVE METERS</Text>
        <Text style={styles.sectionCount}>{providers.length.toString().padStart(2, '0')}</Text>
      </View>

      {providers.length ? (
        <View style={styles.cards}>
          {providers.map(([providerId, provider]) => (
            <ProviderCard key={providerId} providerId={providerId} provider={provider} />
          ))}
        </View>
      ) : (
        <View style={styles.empty}>
          <View style={styles.emptyGrid}>
            {Array.from({ length: 12 }, (_, index) => <View key={index} style={styles.emptyCell} />)}
          </View>
          <Text style={styles.emptyTitle}>No signal yet.</Text>
          <Text style={styles.emptyBody}>Connect a direct API or your desktop bridge to bring quota readings online.</Text>
          <Pressable
            onPress={onGoSetup}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Connect a source</Text>
            <Ionicons name="arrow-forward" size={18} color={colors.ink} />
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 130, gap: 24 },
  titleBlock: { gap: 10, marginTop: 10 },
  title: { color: colors.paper, fontFamily: fonts.display, fontSize: 44, lineHeight: 44, letterSpacing: -1.3 },
  updatedLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  updatedDot: { width: 7, height: 7, borderRadius: 7, backgroundColor: colors.signal },
  updated: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  hero: {
    minHeight: 250,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: '#30382F',
    padding: 20,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  heroOrbOne: {
    position: 'absolute',
    width: 210,
    height: 210,
    borderRadius: 110,
    borderWidth: 1,
    borderColor: '#374234',
    right: -58,
    top: 20,
  },
  heroOrbTwo: {
    position: 'absolute',
    width: 140,
    height: 140,
    borderRadius: 72,
    borderWidth: 1,
    borderColor: '#2B332A',
    right: -22,
    top: 56,
  },
  heroTopline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  eyebrow: { color: colors.muted, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.2 },
  heroStatus: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  heroStatusDot: { width: 6, height: 6, borderRadius: 6 },
  heroStatusText: { fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1 },
  heroReading: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 12 },
  heroNumber: { fontFamily: fonts.display, fontSize: 92, lineHeight: 93, letterSpacing: -5 },
  heroPercentBlock: { marginTop: 13, marginLeft: 8, gap: 1 },
  heroPercent: { fontFamily: fonts.mono, fontSize: 25 },
  heroUsed: { color: colors.dim, fontFamily: fonts.mono, fontSize: 8, letterSpacing: 1 },
  heroFooter: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  heroProvider: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 16 },
  heroResource: { color: colors.muted, fontFamily: fonts.body, fontSize: 12, marginTop: 2 },
  heroCount: { alignItems: 'flex-end' },
  heroCountNumber: { color: colors.paper, fontFamily: fonts.mono, fontSize: 17 },
  heroCountLabel: { color: colors.dim, fontFamily: fonts.mono, fontSize: 8, letterSpacing: 1 },
  loadingCard: {
    minHeight: 190,
    borderRadius: 26,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: { color: colors.muted, fontFamily: fonts.mono, fontSize: 11 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 15,
    backgroundColor: '#211513',
    borderWidth: 1,
    borderColor: '#56332C',
    borderRadius: 18,
  },
  errorIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#321D1A', alignItems: 'center', justifyContent: 'center' },
  errorCopy: { flex: 1, gap: 3 },
  errorTitle: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 14 },
  errorMessage: { color: '#D6A69F', fontFamily: fonts.body, fontSize: 12, lineHeight: 17 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 5 },
  sectionTitle: { color: colors.muted, fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1.6 },
  sectionCount: { color: colors.dim, fontFamily: fonts.mono, fontSize: 10 },
  cards: { gap: 14 },
  empty: {
    padding: 22,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  emptyGrid: { position: 'absolute', right: -16, top: -16, width: 124, flexDirection: 'row', flexWrap: 'wrap', gap: 5, opacity: 0.7 },
  emptyCell: { width: 24, height: 24, borderWidth: 1, borderColor: colors.line, borderRadius: 5 },
  emptyTitle: { color: colors.paper, fontFamily: fonts.display, fontSize: 29 },
  emptyBody: { color: colors.muted, fontFamily: fonts.body, fontSize: 14, lineHeight: 21, maxWidth: 280, marginTop: 5, marginBottom: 20 },
  primaryButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: colors.signal, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14 },
  primaryButtonText: { color: colors.ink, fontFamily: fonts.bodySemibold, fontSize: 14 },
  pressed: { opacity: 0.72 },
});
