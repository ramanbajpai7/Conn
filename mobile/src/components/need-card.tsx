import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { answerNeed, ago, type Need, type NeedAnswer, type Teammate } from '../model';
import { Check, ease, Rise, wait } from '../motion';
import { haptic } from '../prefs';
import { mix, mono, providerHue, providerName, themed, zinc } from '../theme/zinc';
import { Bot, botHex } from './bot';
import { AgentBadge } from './icons';
import { Btn } from './ui';

/* A "Needs you" card on Home, answered where it sits. One tap: that button
   spins while the computer takes the answer and the rest lock (the first
   answer wins), the card says what was decided with a tick drawing in, then
   it slides away and the list closes up. A need answered on the computer
   meanwhile settles the same way, saying so. */

type Phase =
  | { readonly kind: 'open' }
  | { readonly kind: 'busy'; readonly key: string }
  | { readonly kind: 'settled'; readonly say: string }
  | { readonly kind: 'leaving'; readonly say: string };

type Act = { readonly key: string; readonly label: string; readonly say: string; readonly answer: NeedAnswer; readonly kind: 'primary' | 'plain' | 'quiet'; readonly wide?: boolean };

function actsOf(need: Need): Act[] {
  switch (need.kind) {
    case 'permission':
      return [
        { key: 'allow', label: 'Allow', say: 'Allowed', answer: { kind: 'verdict', verdict: 'allow' }, kind: 'primary', wide: true },
        { key: 'deny', label: 'Deny', say: 'Denied', answer: { kind: 'verdict', verdict: 'deny' }, kind: 'plain', wide: true },
      ];
    case 'routine':
      if (need.routineState === 'waiting') return [];
      return [
        { key: 'run', label: 'Run again', say: 'Running again', answer: { kind: 'routine', action: 'run' }, kind: 'primary' },
        { key: 'dismiss', label: 'Dismiss', say: 'Dismissed', answer: { kind: 'routine', action: 'dismiss' }, kind: 'quiet' },
      ];
    case 'question':
      return need.multi
        ? []
        : (need.options ?? []).map((option, i) => ({
            key: `o${i}`,
            label: option.label,
            say: `You chose ${option.label}`,
            answer: { kind: 'option', label: option.label },
            kind: i === 0 ? 'primary' : 'plain',
          }));
    default: {
      const never: never = need.kind;
      return never;
    }
  }
}

function kindText(need: Need): string {
  switch (need.kind) {
    case 'question':
      return 'asks';
    case 'permission':
      return need.command ? 'wants to run' : 'wants to';
    case 'routine':
      return need.routineState === 'waiting' ? 'routine is waiting' : 'routine failed';
    default: {
      const never: never = need.kind;
      return never;
    }
  }
}

export function NeedCard({ need, teammate, gone, now, index, onOpen, onLeft }: {
  need: Need;
  teammate?: Teammate;
  // The need is no longer waiting (answered here or on the computer).
  gone: boolean;
  now: number;
  index: number;
  // Absent inside the chat the need is about.
  onOpen?: () => void;
  onLeft: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'open' });
  const [picked, setPicked] = useState<readonly string[]>([]);
  const live = useRef(true);
  const out = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState<number | null>(null);
  const tint = teammate ? botHex(teammate.color) : providerHue(need.provider ?? 'claude');

  useEffect(() => () => {
    live.current = false;
  }, []);

  async function leave(say: string): Promise<void> {
    if (!live.current) return;
    setPhase({ kind: 'settled', say });
    haptic.settle();
    await wait(1300);
    if (!live.current) return;
    setPhase({ kind: 'leaving', say });
    Animated.timing(out, { toValue: 1, duration: 420, easing: ease, useNativeDriver: false }).start(() => {
      if (live.current) onLeft();
    });
  }

  useEffect(() => {
    if (gone && phase.kind === 'open') void leave(need.kind === 'routine' ? 'Handled on the computer' : 'Answered on the computer');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  async function act(item: Act): Promise<void> {
    if (phase.kind !== 'open') return;
    haptic.tap();
    setPhase({ kind: 'busy', key: item.key });
    const [ok] = await Promise.all([answerNeed(need, item.answer), wait(750)]);
    if (!live.current) return;
    if (!ok) {
      setPhase({ kind: 'open' });
      return;
    }
    await leave(item.say);
  }

  const acts = actsOf(need);
  // A teammate's card that takes several answers: tap each, then Send.
  const many = need.kind === 'question' && need.multi === true && need.origin === 'extras' ? need.options ?? [] : [];
  const name = teammate?.name ?? providerName(need.provider ?? 'claude');
  const settled = phase.kind === 'settled' || phase.kind === 'leaving';
  const shrink = height === null ? {} : {
    height: out.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }),
    marginTop: out.interpolate({ inputRange: [0, 1], outputRange: [index > 0 ? 10 : 0, 0] }),
  };

  return (
    <Animated.View
      style={[
        { opacity: out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateX: out.interpolate({ inputRange: [0, 1], outputRange: [0, 40] }) }] },
        phase.kind === 'leaving' ? { ...shrink, overflow: 'hidden' } : { marginTop: index > 0 ? 10 : 0 },
      ]}
    >
      <Rise delay={index * 60}>
        <View
          onLayout={(e) => {
            if (phase.kind !== 'leaving') setHeight(e.nativeEvent.layout.height);
          }}
          style={[styles.card, { borderColor: settled ? zinc.line : mix(zinc.needs, zinc.line, 0.38) }, settled && styles.settledCard]}
        >
          <View style={styles.who}>
            {teammate ? <Bot mark={teammate.mark} color={teammate.color} size={26} pose={settled ? 'idle' : 'waiting'} /> : <AgentBadge provider={need.provider ?? 'claude'} size={26} />}
            <Text style={styles.name} numberOfLines={1}>
              {name} <Text style={styles.kind}>{kindText(need)}</Text>
            </Text>
            <Text style={styles.when}>{ago(need.at, now)}</Text>
          </View>
          <Text style={styles.ask}>{need.title}</Text>
          {need.text && need.kind !== 'permission' ? <Text style={styles.text}>{need.text}</Text> : null}
          {!teammate && need.chatTitle ? <Text style={styles.where} numberOfLines={1}>in {need.chatTitle}</Text> : null}
          {need.command ? (
            <View style={styles.cmd}>
              <Text style={styles.cmdText} numberOfLines={1}>
                $ {need.command}
              </Text>
            </View>
          ) : null}
          {settled ? (
            <Rise>
              <View style={styles.settled}>
                <Check size={16} />
                <Text style={styles.settledText}>{phase.say}</Text>
              </View>
            </Rise>
          ) : (
            <View style={styles.acts}>
              {acts.map((item) => (
                <Btn
                  key={item.key}
                  label={item.label}
                  kind={item.kind}
                  tint={item.kind === 'primary' ? tint : undefined}
                  wide={item.wide}
                  busy={phase.kind === 'busy' && phase.key === item.key}
                  locked={phase.kind === 'busy' && phase.key !== item.key}
                  onPress={() => void act(item)}
                />
              ))}
              {many.map((option) => {
                const on = picked.includes(option.label);
                return (
                  <Btn
                    key={option.label}
                    label={option.label}
                    kind={on ? 'primary' : 'plain'}
                    tint={on ? tint : undefined}
                    locked={phase.kind === 'busy'}
                    onPress={() => {
                      haptic.pick();
                      setPicked(on ? picked.filter((label) => label !== option.label) : [...picked, option.label]);
                    }}
                  />
                );
              })}
              {many.length > 0 && picked.length > 0 ? (
                <Btn
                  label="Send"
                  kind="primary"
                  tint={tint}
                  busy={phase.kind === 'busy' && phase.key === 'many'}
                  onPress={() => void act({ key: 'many', label: 'Send', say: `You chose ${picked.join(', ')}`, answer: { kind: 'options', labels: picked }, kind: 'primary' })}
                />
              ) : null}
              {onOpen ? <Btn label="Open" kind="quiet" locked={phase.kind === 'busy'} onPress={onOpen} /> : null}
            </View>
          )}
        </View>
      </Rise>
    </Animated.View>
  );
}

const styles = themed(() => StyleSheet.create({
  card: { backgroundColor: zinc.sheet, borderWidth: 1, borderRadius: 18, padding: 14 },
  settledCard: { opacity: 0.7 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 13.5, fontWeight: '600', color: zinc.fg },
  kind: { color: zinc.fg3, fontWeight: '400' },
  when: { color: zinc.fg3, fontSize: 12 },
  ask: { marginTop: 10, marginBottom: 12, fontSize: 15.5, lineHeight: 21, color: zinc.fg },
  text: { marginTop: -6, marginBottom: 12, fontSize: 13.5, color: zinc.fg2 },
  where: { marginTop: -8, marginBottom: 12, fontSize: 12.5, color: zinc.fg3 },
  cmd: { backgroundColor: zinc.code, borderWidth: 1, borderColor: zinc.line, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 11, marginTop: -2, marginBottom: 12 },
  cmdText: { fontFamily: mono, fontSize: 12.5, color: zinc.fg2 },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  settledText: { color: zinc.fg2, fontSize: 13.5 },
}));
