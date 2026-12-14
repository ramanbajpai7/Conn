import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Breathe, Pop, Press, Rise, Spinner, stagger, useOpen } from '../motion';
import { useLink } from '../model';
import { go } from '../nav';
import { alpha, themed, type as typeRamp, zinc } from '../theme/zinc';
import { Icon, RoundIcon } from './icons';

/* The prototype's parts: section labels, grouped rows, cards, buttons,
   chips, dots and pills, and the bottom sheet. */

export function Screen({ children, top = 4, bottom = 120, inset = true }: { children: ReactNode; top?: number; bottom?: number; inset?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={{ paddingTop: (inset ? insets.top : 0) + top, paddingBottom: bottom + insets.bottom, paddingHorizontal: 16 }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {Children.toArray(children).filter(isValidElement).map((child, i) => (
        <Rise key={child.key ?? i} delay={stagger(i)}>
          {child}
        </Rise>
      ))}
    </ScrollView>
  );
}

// The computer this phone drives and how the link to it is, as a chip at
// the top of every tab. Opens the You screen.
function LinkChip() {
  const link = useLink();
  const text = link.phase === 'online'
    ? link.computer
    : link.phase === 'reconnecting'
      ? 'Reconnecting…'
      : link.phase === 'offline'
        ? 'Offline'
        : 'Connecting…';
  const tone = link.phase === 'online' ? 'working' : link.phase === 'offline' ? 'failed' : 'needs';
  return (
    <Press onPress={() => go.you(true)} accessibilityRole="button" accessibilityLabel={`${text}. Open settings`} style={styles.linkChip} scale={0.96}>
      <Dot tone={tone} pulse={link.phase !== 'online' && link.phase !== 'offline'} />
      <Text style={styles.linkText} numberOfLines={1}>
        {text}
      </Text>
      <Icon name="chevron" size={13} color={zinc.fg3} />
    </Press>
  );
}

// A tab's header: the computer chip and the tab's actions on one line, the
// title and what is going on under it. `bar={false}` (the You screen) keeps
// only the title with its own action beside it.
export function Head({ title, sub, children, bar = true }: { title: string; sub?: ReactNode; children?: ReactNode; bar?: boolean }) {
  if (!bar) {
    return (
      <View style={styles.headPlain}>
        <View style={styles.grow}>
          <Text style={typeRamp.h1} accessibilityRole="header">
            {title}
          </Text>
          {sub ? <View style={styles.sub}>{sub}</View> : null}
        </View>
        {children}
      </View>
    );
  }
  return (
    <View style={styles.head}>
      <View style={styles.headBar}>
        <LinkChip />
        <View style={styles.grow} />
        {children}
        <Press onPress={() => go.you(true)} accessibilityRole="button" accessibilityLabel="You" scale={0.94}>
          <RoundIcon name="you" />
        </Press>
      </View>
      <Text style={styles.headTitle} accessibilityRole="header">
        {title}
      </Text>
      {sub ? <View style={styles.sub}>{sub}</View> : null}
    </View>
  );
}

export function Sub({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.subText, style]}>{children}</Text>;
}

export function Label({ children, count, more, onMore }: {
  children: string;
  count?: number;
  more?: string;
  onMore?: () => void;
}) {
  return (
    <View style={styles.label}>
      <Text style={styles.labelText}>{children}</Text>
      {count !== undefined ? (
        <Pop token={count}>
          <Text style={[styles.labelText, styles.labelCount]}>{count}</Text>
        </Pop>
      ) : null}
      {more ? (
        <Pressable onPress={onMore} hitSlop={8} style={styles.more} accessibilityRole="button">
          <Text style={styles.moreText}>{more}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Rows({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const kids = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[styles.rows, style]}>
      {kids.map((child, i) => (
        <View key={child.key ?? i} style={i > 0 ? styles.rule : undefined}>
          {child}
        </View>
      ))}
    </View>
  );
}

export function Row({ onPress, children, label, style }: {
  onPress?: () => void;
  children: ReactNode;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  if (!onPress) return <View style={[styles.row, style]}>{children}</View>;
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.row, style]} pressedStyle={styles.rowDown}>
      {children}
    </Press>
  );
}

export function RowBody({ title, when, line, tone, role }: {
  title: string;
  when?: string;
  line?: string;
  tone?: 'needs' | 'working' | 'failed';
  role?: string;
}) {
  return (
    <View style={styles.body}>
      <View style={styles.rowTop}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
          {role ? <Text style={styles.role}>{`  ${role}`}</Text> : null}
        </Text>
        {when ? <Text style={styles.when}>{when}</Text> : null}
      </View>
      {line ? (
        <Text
          style={[styles.line, tone === 'needs' && styles.lineNeeds, tone === 'working' && styles.lineWorking, tone === 'failed' && styles.lineFailed]}
          numberOfLines={1}
        >
          {line}
        </Text>
      ) : null}
    </View>
  );
}

export function Card({ children, style, tint }: { children: ReactNode; style?: StyleProp<ViewStyle>; tint?: string }) {
  return <View style={[styles.card, tint ? { borderColor: tint } : null, style]}>{children}</View>;
}

export type BtnKind = 'primary' | 'plain' | 'quiet';

export function Btn({ label, kind = 'plain', onPress, busy, locked, wide, tint, small, children }: {
  label: string;
  kind?: BtnKind;
  onPress?: () => void;
  busy?: boolean;
  locked?: boolean;
  wide?: boolean;
  tint?: string;
  small?: boolean;
  children?: ReactNode;
}) {
  const primary = kind === 'primary';
  const fg = primary ? '#FFFFFF' : kind === 'quiet' ? zinc.fg2 : zinc.fg;
  return (
    <Press
      onPress={busy || locked ? undefined : onPress}
      disabled={busy || locked}
      scale={0.96}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!locked, busy: !!busy }}
      style={[
        styles.btn,
        small && styles.btnSmall,
        primary && { backgroundColor: tint ?? zinc.brand, borderColor: 'transparent' },
        kind === 'quiet' && styles.btnQuiet,
        wide && styles.wide,
        locked && !busy && styles.locked,
      ]}
    >
      {busy ? <Spinner size={small ? 13 : 16} color={fg} /> : null}
      {children}
      <Text style={[styles.btnText, small && styles.btnTextSmall, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </Press>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Press
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Press>
  );
}

export type DotTone = 'working' | 'needs' | 'idle' | 'failed';

export function Dot({ tone = 'working', pulse }: { tone?: DotTone; pulse?: boolean }) {
  const color = tone === 'working' ? zinc.working : tone === 'needs' ? zinc.needs : tone === 'failed' ? zinc.failed : zinc.fg3;
  const dot = <View style={[styles.dot, { backgroundColor: color }]} />;
  return pulse ? <Breathe>{dot}</Breathe> : dot;
}

export function Pill({ count }: { count: number }) {
  return (
    <Pop token={count} onMount>
      <View style={[styles.pill, { backgroundColor: alpha(zinc.needs, 0.18) }]}>
        <Text style={[styles.pillText, { color: zinc.needs }]}>{count}</Text>
      </View>
    </Pop>
  );
}

export function Empty({ art, title, body, children }: { art?: ReactNode; title: string; body: string; children?: ReactNode }) {
  return (
    <View style={styles.empty}>
      {art}
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {children}
    </View>
  );
}

// A sheet from the bottom over a scrim. Stays drawn while it slides away.
export function Sheet({ open, onClose, children, title }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
}) {
  const insets = useSafeAreaInsets();
  const t = useOpen(open, 300);
  const [shown, setShown] = useState(open);
  const [height, setHeight] = useState(600);
  useEffect(() => {
    if (open) {
      setShown(true);
      return undefined;
    }
    const timer = setTimeout(() => setShown(false), 320);
    return () => clearTimeout(timer);
  }, [open]);
  if (!shown) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: zinc.scrim, opacity: t }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={[
          styles.sheet,
          { paddingBottom: 34 + insets.bottom },
          { transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [height * 1.05, 0] }) }] },
        ]}
      >
        <View style={styles.grab} />
        <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
          {title ? <Text style={styles.sheetTitle}>{title}</Text> : null}
          {children}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export const ui = themed(() => StyleSheet.create({
  sheetSub: {
    fontSize: 12.5,
    color: zinc.fg3,
    marginTop: 14,
    marginBottom: 4,
    fontWeight: '600',
  },
}));

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: zinc.ground },
  head: { paddingTop: 6, paddingHorizontal: 4, paddingBottom: 2 },
  headPlain: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingTop: 8, paddingHorizontal: 4, paddingBottom: 4 },
  headBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: -4, marginBottom: 18 },
  headTitle: { fontSize: 32, lineHeight: 38, fontWeight: '700', color: zinc.fg, letterSpacing: -0.8 },
  linkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 38,
    maxWidth: 220,
    paddingLeft: 13,
    paddingRight: 10,
    borderRadius: 99,
    backgroundColor: zinc.sheet,
    borderWidth: 1,
    borderColor: zinc.line,
  },
  linkText: { flexShrink: 1, fontSize: 13.5, fontWeight: '600', color: zinc.fg },
  grow: { flex: 1, minWidth: 0 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  subText: { color: zinc.fg2, fontSize: 13.5 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22, marginBottom: 8, marginHorizontal: 4 },
  labelText: { fontSize: 12.5, fontWeight: '600', color: zinc.fg3 },
  labelCount: { fontWeight: '500' },
  more: { marginLeft: 'auto' },
  moreText: { fontSize: 12.5, fontWeight: '500', color: zinc.fg2 },
  rows: { backgroundColor: zinc.sheet, borderWidth: 1, borderColor: zinc.line, borderRadius: 18, overflow: 'hidden' },
  rule: { borderTopWidth: 1, borderTopColor: zinc.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14 },
  rowDown: { backgroundColor: zinc.hover },
  body: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  rowTitle: { flex: 1, fontWeight: '600', fontSize: 15, color: zinc.fg },
  role: { fontWeight: '400', fontSize: 12, color: zinc.fg3 },
  when: { fontSize: 12, color: zinc.fg3 },
  line: { color: zinc.fg2, fontSize: 13.5, marginTop: 1 },
  lineNeeds: { color: zinc.needs, fontWeight: '500' },
  lineWorking: { color: zinc.working },
  lineFailed: { color: zinc.failed },
  card: { backgroundColor: zinc.sheet, borderWidth: 1, borderColor: zinc.line, borderRadius: 18, padding: 14 },
  btn: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: zinc.line2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btnSmall: { minHeight: 34, paddingHorizontal: 12 },
  btnQuiet: { borderColor: 'transparent', paddingHorizontal: 10 },
  btnText: { fontWeight: '600', fontSize: 14 },
  btnTextSmall: { fontSize: 13 },
  wide: { flexGrow: 1, flexBasis: 0 },
  locked: { opacity: 0.35 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: zinc.line2, justifyContent: 'center' },
  chipOn: { backgroundColor: zinc.fg, borderColor: 'transparent' },
  chipText: { color: zinc.fg2, fontSize: 13.5, fontWeight: '500' },
  chipTextOn: { color: zinc.ground },
  dot: { width: 7, height: 7, borderRadius: 99 },
  pill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99 },
  pillText: { fontSize: 11, fontWeight: '600' },
  empty: { alignItems: 'center', paddingVertical: 22, paddingHorizontal: 20, gap: 6 },
  emptyTitle: { color: zinc.fg, fontSize: 16, fontWeight: '700', marginTop: 6 },
  emptyBody: { color: zinc.fg2, fontSize: 14, textAlign: 'center', lineHeight: 19 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '78%',
    backgroundColor: zinc.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 10,
    paddingHorizontal: 16,
  },
  grab: { width: 38, height: 5, borderRadius: 9, backgroundColor: zinc.line2, alignSelf: 'center', marginBottom: 14 },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: zinc.fg, marginBottom: 10 },
}));
