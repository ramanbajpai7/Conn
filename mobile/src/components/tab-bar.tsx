import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNeeds } from '../model';
import { ease, Pop, Press, useReducedMotion } from '../motion';
import { go, useNav, type Tab } from '../nav';
import { themed, zinc } from '../theme/zinc';
import { Icon, type IconName } from './icons';

const TABS: readonly { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'team', label: 'Team', icon: 'team' },
  { id: 'schedule', label: 'Schedule', icon: 'schedule' },
];

// The floating tab bar. A highlight glides to the tab that is on; Home
// carries how many things need you.
export function TabBar() {
  const nav = useNav();
  const needs = useNeeds().length;
  const insets = useSafeAreaInsets();
  const still = useReducedMotion();
  const [boxes, setBoxes] = useState<Partial<Record<Tab, LayoutRectangle>>>({});
  const x = useRef(new Animated.Value(0)).current;
  const w = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  const current = nav.you ? null : nav.tab;

  useEffect(() => {
    const box = current ? boxes[current] : undefined;
    if (!box) return;
    if (!placed.current || still) {
      placed.current = true;
      x.setValue(box.x);
      w.setValue(box.width);
      return;
    }
    Animated.parallel([
      Animated.timing(x, { toValue: box.x, duration: 300, easing: ease, useNativeDriver: false }),
      Animated.timing(w, { toValue: box.width, duration: 300, easing: ease, useNativeDriver: false }),
    ]).start();
  }, [current, boxes, x, w, still]);

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: 22 + Math.max(0, insets.bottom - 12) }]}>
      <View style={styles.bar} accessibilityRole="tablist">
        <Animated.View style={[styles.glider, { width: w, transform: [{ translateX: x }], opacity: current ? 1 : 0 }]} />
        {TABS.map((tab) => {
          const on = current === tab.id;
          return (
            <Press
              key={tab.id}
              onPress={() => go.tab(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={tab.id === 'home' && needs > 0 ? `Home, ${needs} need you` : tab.label}
              style={styles.tab}
              scale={0.94}
              onLayout={(e) => {
                const box = e.nativeEvent.layout;
                setBoxes((cur) => ({ ...cur, [tab.id]: box }));
              }}
            >
              <View style={styles.tabInner}>
                <Pop token={on ? `on${tab.id}` : 'off'}>
                  <Icon name={tab.icon} size={21} color={on ? zinc.fg : zinc.fg3} />
                </Pop>
                <Text style={[styles.label, { color: on ? zinc.fg : zinc.fg3 }]}>{tab.label}</Text>
                {tab.id === 'home' && needs > 0 ? (
                  <Pop token={needs} onMount style={styles.badge}>
                    <Text style={styles.badgeText}>{needs}</Text>
                  </Pop>
                ) : null}
              </View>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  bar: {
    flexDirection: 'row',
    gap: 2,
    padding: 6,
    borderRadius: 99,
    backgroundColor: zinc.bar,
    boxShadow: zinc.shadow,
  },
  glider: { position: 'absolute', top: 6, left: 0, height: 46, borderRadius: 99, backgroundColor: zinc.hover },
  tab: { borderRadius: 99 },
  tabInner: { height: 46, minWidth: 76, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontSize: 10.5, fontWeight: '600' },
  badge: {
    position: 'absolute',
    top: 4,
    right: 20,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 99,
    backgroundColor: zinc.needs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#1A1205', fontSize: 10, fontWeight: '700', lineHeight: 16 },
}));
