import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

interface Props {
  value: number;
}

export function QuotaBar({ value }: Props) {
  const normalized = Math.max(0, Math.min(1, value));
  const segments = 20;
  const active = Math.round(normalized * segments);
  const color = normalized >= 0.9 ? colors.danger : normalized >= 0.7 ? colors.amber : colors.signal;
  return (
    <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: segments }, (_, index) => (
        <View
          key={index}
          style={[styles.segment, index < active ? { backgroundColor: color } : styles.inactive]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', gap: 3, height: 7, width: '100%' },
  segment: { flex: 1, minWidth: 2, borderRadius: 2 },
  inactive: { backgroundColor: colors.line },
});
