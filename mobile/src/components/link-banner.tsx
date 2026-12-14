import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLink } from '../model';
import { Check, springy, Spinner, useLoop, useOpen } from '../motion';
import { themed, zinc } from '../theme/zinc';
import { Icon } from './icons';

/* The link dropping is said, and so is its return: a pill slides down
   with "Reconnecting…" and a spinner, turns into "Back online" with a tick,
   then slides away. A thin bar runs along the top while the phone catches
   up. Nothing freezes silently. */

export function LinkBanner() {
  const link = useLink();
  const insets = useSafeAreaInsets();
  const down = link.phase === 'reconnecting' || link.phase === 'offline';
  const show = down || link.back;
  const [text, setText] = useState('');
  useEffect(() => {
    if (link.phase === 'reconnecting') setText(`Reconnecting to ${link.computer}…`);
    else if (link.phase === 'offline') setText(link.reason || 'Offline');
    else if (link.back) setText('Back online');
  }, [link]);
  const t = useOpen(show, 350, springy);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[
        styles.wrap,
        { top: insets.top + 8, opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [-80, 0] }) }] },
      ]}
    >
      <View style={styles.banner}>
        {link.phase === 'reconnecting' ? (
          <Spinner size={13} color={zinc.fg} />
        ) : link.phase === 'offline' ? (
          <Icon name="close" size={14} color={zinc.failed} />
        ) : (
          <Check size={15} />
        )}
        <Text style={styles.text} numberOfLines={1}>
          {text}
        </Text>
      </View>
    </Animated.View>
  );
}

export function SyncBar({ on }: { on: boolean }) {
  const insets = useSafeAreaInsets();
  const t = useLoop(1000, on);
  const shown = useOpen(on, 200);
  const [w, setW] = useState(390);
  return (
    <Animated.View
      pointerEvents="none"
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[styles.sync, { top: insets.top, opacity: shown }]}
    >
      <Animated.View
        style={[
          styles.syncFill,
          { width: w * 0.3, transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-w * 0.3, w * 1.05] }) }] },
        ]}
      />
    </Animated.View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 99,
    backgroundColor: zinc.bar,
    boxShadow: zinc.shadow,
    maxWidth: '92%',
  },
  text: { color: zinc.fg, fontSize: 13, fontWeight: '600' },
  sync: { position: 'absolute', left: 0, right: 0, height: 2, overflow: 'hidden' },
  syncFill: { height: 2, borderRadius: 9, backgroundColor: zinc.brand },
}));
