import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Press } from '../motion';
import { themed, zinc } from '../theme/zinc';
import { Icon } from './icons';

// The header of a screen that slid in over the tabs: back, who or what it
// is, a status line under the name.
export function PanelHead({ onBack, art, title, sub, right }: {
  onBack: () => void;
  art: ReactNode;
  title: string;
  sub: ReactNode;
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
      <Press onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.back} scale={0.9}>
        <Icon name="back" size={19} width={2.2} />
      </Press>
      {art}
      <View style={styles.grow}>
        <Text style={styles.name} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.sub}>{sub}</View>
      </View>
      {right}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: zinc.line,
    backgroundColor: zinc.ground,
  },
  back: { width: 38, height: 38, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  name: { fontWeight: '600', fontSize: 16, lineHeight: 19, color: zinc.fg },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
}));
