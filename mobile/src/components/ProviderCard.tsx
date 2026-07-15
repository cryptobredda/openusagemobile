import { StyleSheet, Text, View } from 'react-native';
import {
  labelForResource,
  resourceUtilization,
  type LimitResource,
  type LimitsProvider,
} from '../model/limits';
import { colors, fonts, providerColors } from '../theme';
import { QuotaBar } from './QuotaBar';

function numberLabel(value: number, unit: string): string {
  if (unit === 'percent') return `${Math.round(value)}%`;
  if (unit === 'usd') return `$${value.toFixed(2)}`;
  if (unit === 'credits') return `${Math.round(value).toLocaleString()} cr`;
  if (unit === 'tokens') return `${Math.round(value).toLocaleString()} tok`;
  if (unit === 'searches') return `${Math.round(value).toLocaleString()}`;
  if (unit === 'count') return Math.round(value).toLocaleString();
  return `${Math.round(value).toLocaleString()} ${unit}`;
}

function valueLabel(resource: LimitResource): string {
  if (resource.kind === 'balance') return numberLabel(resource.available ?? 0, resource.unit);
  if (resource.unit === 'percent') return `${Math.round(resource.used ?? 0)}%`;
  if (resource.limit !== undefined) {
    return `${numberLabel(resource.used ?? 0, resource.unit)} / ${numberLabel(resource.limit, resource.unit)}`;
  }
  return numberLabel(resource.used ?? 0, resource.unit);
}

function resetLabel(dateString?: string): string | undefined {
  if (!dateString) return undefined;
  const deltaMinutes = Math.round((Date.parse(dateString) - Date.now()) / 60_000);
  if (deltaMinutes <= 0) return 'reset due';
  if (deltaMinutes < 60) return `resets in ${deltaMinutes}m`;
  if (deltaMinutes < 1_440) return `resets in ${Math.floor(deltaMinutes / 60)}h ${deltaMinutes % 60}m`;
  return `resets in ${Math.floor(deltaMinutes / 1_440)}d`;
}

function ResourceRow({ resourceId, resource }: { resourceId: string; resource: LimitResource }) {
  const utilization = resourceUtilization(resource);
  const reset = resetLabel(resource.resetsAt);
  const label = labelForResource(resourceId);
  const value = valueLabel(resource);
  return (
    <View
      style={styles.resource}
      accessible
      accessibilityLabel={`${label}, ${value}${reset ? `, ${reset}` : ''}`}
    >
      <View style={styles.resourceHeader}>
        <View style={styles.resourceTitleLine}>
          <Text style={styles.resourceLabel}>{label}</Text>
          {reset ? <Text style={styles.reset}>{reset}</Text> : null}
        </View>
        <Text style={styles.resourceValue}>{value}</Text>
      </View>
      {utilization !== undefined ? <QuotaBar value={utilization} /> : <View style={styles.balanceRule} />}
    </View>
  );
}

export function ProviderCard({ providerId, provider }: { providerId: string; provider: LimitsProvider }) {
  const accent = providerColors[providerId] ?? colors.signal;
  return (
    <View style={[styles.card, { borderTopColor: accent }]}>
      <View style={styles.header}>
        <View style={styles.identity}>
          <View style={[styles.mark, { backgroundColor: accent }]}>
            <Text style={styles.markText}>{provider.displayName.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={styles.identityText}>
            <Text style={styles.name}>{provider.displayName}</Text>
            <Text style={styles.plan}>{provider.plan ?? 'Connected'}</Text>
          </View>
        </View>
        <View style={[styles.state, provider.stale && styles.stateStale]}>
          <View style={[styles.stateDot, provider.stale && styles.stateDotStale]} />
          <Text style={[styles.stateText, provider.stale && styles.stateTextStale]}>
            {provider.stale ? 'STALE' : 'LIVE'}
          </Text>
        </View>
      </View>
      <View style={styles.resources}>
        {Object.entries(provider.resources).map(([resourceId, resource]) => (
          <ResourceRow key={resourceId} resourceId={resourceId} resource={resource} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.softLine,
    borderTopWidth: 3,
    borderRadius: 22,
    padding: 18,
    gap: 20,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  mark: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  markText: { color: colors.ink, fontFamily: fonts.display, fontSize: 22, marginTop: 2 },
  identityText: { flex: 1 },
  name: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 17 },
  plan: { color: colors.muted, fontFamily: fonts.body, fontSize: 13, marginTop: 2 },
  state: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1D281A',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  stateStale: { backgroundColor: '#2D2416' },
  stateDot: { width: 6, height: 6, borderRadius: 6, backgroundColor: colors.signal },
  stateDotStale: { backgroundColor: colors.amber },
  stateText: { color: colors.signal, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1 },
  stateTextStale: { color: colors.amber },
  resources: { gap: 20 },
  resource: { gap: 9 },
  resourceHeader: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  resourceTitleLine: { flex: 1, gap: 2 },
  resourceLabel: { color: colors.paper, fontFamily: fonts.bodyMedium, fontSize: 14 },
  reset: { color: colors.dim, fontFamily: fonts.mono, fontSize: 10 },
  resourceValue: { color: colors.paper, fontFamily: fonts.mono, fontSize: 13, textAlign: 'right' },
  balanceRule: { height: 1, backgroundColor: colors.line },
});
