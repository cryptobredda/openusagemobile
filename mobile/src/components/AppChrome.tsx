import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts } from '../theme';

export type TabId = 'dashboard' | 'setup' | 'settings';

const tabs: { id: TabId; label: string; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'dashboard', label: 'Pulse', icon: 'pulse-outline', activeIcon: 'pulse' },
  { id: 'setup', label: 'Sources', icon: 'git-branch-outline', activeIcon: 'git-branch' },
  { id: 'settings', label: 'Settings', icon: 'options-outline', activeIcon: 'options' },
];

export function BrandHeader({ demo }: { demo: boolean }) {
  return (
    <View style={styles.brandHeader}>
      <View style={styles.brandLockup} accessibilityRole="header">
        <View style={styles.brandMark}>
          <View style={styles.brandNeedle} />
        </View>
        <View>
          <Text style={styles.brandName}>PulseQuota</Text>
          <Text style={styles.brandEdition}>MOBILE / UNOFFICIAL</Text>
        </View>
      </View>
      {demo ? (
        <View style={styles.demoPill}>
          <Text style={styles.demoPillText}>DEMO</Text>
        </View>
      ) : null}
    </View>
  );
}

export function TabBar({ active, onChange }: { active: TabId; onChange: (tab: TabId) => void }) {
  return (
    <View style={styles.tabShell} accessibilityRole="tablist">
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <Pressable
            key={tab.id}
            onPress={() => onChange(tab.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={`${tab.label} tab`}
            style={({ pressed }) => [styles.tab, selected && styles.tabActive, pressed && styles.pressed]}
          >
            <Ionicons
              name={selected ? tab.activeIcon : tab.icon}
              size={20}
              color={selected ? colors.ink : colors.muted}
            />
            <Text style={[styles.tabLabel, selected && styles.tabLabelActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  brandHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  brandLockup: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised,
    justifyContent: 'center',
    alignItems: 'center',
    transform: [{ rotate: '-14deg' }],
  },
  brandNeedle: { width: 3, height: 22, borderRadius: 2, backgroundColor: colors.signal },
  brandName: { color: colors.paper, fontFamily: fonts.display, fontSize: 23, lineHeight: 25 },
  brandEdition: { color: colors.dim, fontFamily: fonts.mono, fontSize: 8, letterSpacing: 1.5, marginTop: 2 },
  demoPill: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: '#25301D',
    borderColor: '#405B2C',
    borderWidth: 1,
    borderRadius: 99,
  },
  demoPillText: { color: colors.signal, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.2 },
  tabShell: {
    flexDirection: 'row',
    gap: 5,
    padding: 6,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: '#111411F5',
  },
  tab: {
    flex: 1,
    minHeight: 55,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  tabActive: { backgroundColor: colors.signal },
  tabLabel: { color: colors.muted, fontFamily: fonts.bodyMedium, fontSize: 12 },
  tabLabelActive: { color: colors.ink, fontFamily: fonts.bodySemibold },
  pressed: { opacity: 0.74 },
});
