import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';
import { chat, type SessionId } from '../chat';
import { Bot, botHex } from '../components/bot';
import { AgentBadge, RoundIcon } from '../components/icons';
import { NeedCard } from '../components/need-card';
import { Dot, Empty, Head, Label, Row, RowBody, Rows, Screen, Sub } from '../components/ui';
import { ago, useHome, useLink, useNow, useTeammates, type Need, type Teammate, type WorkingRow } from '../model';
import { Press, Rise, Skeleton, useLoop } from '../motion';
import { go } from '../nav';
import { providerHue, providerName, themed, zinc } from '../theme/zinc';

// Needs stay drawn after they stop waiting, until their card has left.
function useShownNeeds(needs: readonly Need[]): { shown: Need[]; gone: Set<string>; left: (id: string) => void } {
  const kept = useRef(new Map<string, Need>());
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const live = new Set(needs.map((n) => n.id));
  for (const need of needs) kept.current.set(need.id, need);
  const shown: Need[] = [];
  const gone = new Set<string>();
  for (const [id, need] of kept.current) {
    if (out.has(id)) continue;
    if (!live.has(id)) gone.add(id);
    shown.push(need);
  }
  return {
    shown,
    gone,
    left: (id) => {
      kept.current.delete(id);
      setOut((cur) => new Set(cur).add(id));
    },
  };
}

export function openChat(id: SessionId | null | undefined): void {
  if (!id) return;
  chat.open(id);
}

function Who({ teammate, provider, size, pose }: { teammate?: Teammate; provider: string; size: number; pose: 'idle' | 'working' | 'waiting' }) {
  return teammate
    ? <Bot mark={teammate.mark} color={teammate.color} size={size} pose={pose} />
    : <AgentBadge provider={provider} size={size} />;
}

function LiveCard({ row, teammate }: { row: WorkingRow; teammate?: Teammate }) {
  const t = useLoop(1600);
  const hue = teammate ? botHex(teammate.color) : providerHue(row.provider);
  return (
    <Press onPress={() => openChat(row.chat)} accessibilityRole="button" accessibilityLabel={`${row.title}, ${row.step}`} style={styles.live}>
      <View style={styles.liveWho}>
        <Who teammate={teammate} provider={row.provider} size={26} pose="working" />
        <Text style={styles.liveName} numberOfLines={1}>
          {teammate?.name ?? providerName(row.provider)}
        </Text>
      </View>
      <Text style={styles.liveTitle} numberOfLines={1}>
        {row.title}
      </Text>
      <View style={styles.step}>
        <Dot />
        <Text style={styles.stepText} numberOfLines={1}>
          {row.step}
        </Text>
      </View>
      <View style={styles.bar}>
        <Animated.View
          style={[
            styles.barFill,
            { backgroundColor: hue, transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-80, 210] }) }] },
          ]}
        />
      </View>
    </Press>
  );
}

export function HomeScreen() {
  const home = useHome();
  const link = useLink();
  const mates = useTeammates();
  const now = useNow();
  const { shown, gone, left } = useShownNeeds(home.needs);
  const open = home.needs.length;
  const mateOf = (id?: string) => (id ? mates.find((t) => t.id === id) : undefined);
  const guide = useMemo(() => mates[0], [mates]);

  const status = link.phase === 'online'
    ? link.computer
    : link.phase === 'reconnecting'
      ? 'Reconnecting…'
      : link.phase === 'offline'
        ? 'Offline'
        : 'Connecting…';
  const tone = link.phase === 'online' ? 'working' : link.phase === 'offline' ? 'failed' : 'needs';

  return (
    <Screen>
      <Head
        key="head"
        title="Home"
        sub={(
          <>
            <Dot tone={tone} pulse={link.phase !== 'online' && link.phase !== 'offline'} />
            <Sub>
              {status}
              {home.loading ? '' : ` · ${open ? `${open} need${open === 1 ? 's' : ''} you` : 'All clear'}`}
            </Sub>
          </>
        )}
      >
        <Press onPress={() => go.you(true)} accessibilityRole="button" accessibilityLabel="You" scale={0.94}>
          <RoundIcon name="you" />
        </Press>
      </Head>

      <View key="needs">
        <Label count={home.loading ? undefined : open}>Needs you</Label>
        {home.loading ? (
          <>
            <Skeleton height={132} style={styles.skel} />
            <Skeleton height={132} style={styles.skel} />
          </>
        ) : (
          <>
            {shown.map((need, i) => (
              <NeedCard
                key={need.id}
                need={need}
                teammate={mateOf(need.teammate)}
                gone={gone.has(need.id)}
                now={now}
                index={i}
                onOpen={() => openChat(need.chat)}
                onLeft={() => left(need.id)}
              />
            ))}
            {open === 0 && shown.length === 0 ? (
              <Rise>
                <Empty
                  art={guide ? <Bot mark={guide.mark} color={guide.color} size={54} pose="waiting" /> : <RoundIcon name="bolt" size={54} color={zinc.working} />}
                  title="All clear"
                  body="Nobody is waiting on you."
                />
              </Rise>
            ) : null}
          </>
        )}
      </View>

      <View key="working">
        <Label count={home.loading ? undefined : home.working.length}>Working now</Label>
        {home.loading ? (
          <View style={styles.stripRow}>
            <Skeleton height={64} width={210} />
            <Skeleton height={64} width={210} />
          </View>
        ) : home.working.length === 0 ? (
          <Text style={styles.quiet}>Nothing is running right now.</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.stripRow}>
            {home.working.map((row) => (
              <LiveCard key={row.key} row={row} teammate={mateOf(row.teammate)} />
            ))}
          </ScrollView>
        )}
      </View>

      <View key="done">
        <Label more="All chats" onMore={() => go.tab('team')}>
          Recently done
        </Label>
        {home.loading ? (
          <Skeleton height={64} />
        ) : home.done.length === 0 ? (
          <Text style={styles.quiet}>Finished chats show up here.</Text>
        ) : (
          <Rows>
            {home.done.map((row) => {
              const mate = mateOf(row.teammate);
              return (
                <Row key={row.key} onPress={() => openChat(row.chat)} label={row.title}>
                  <Who teammate={mate} provider={row.provider} size={40} pose="idle" />
                  <RowBody title={mate ? mate.name : row.title} when={ago(row.at, now)} line={row.line} />
                </Row>
              );
            })}
          </Rows>
        )}
      </View>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  skel: { marginBottom: 10 },
  strip: { marginHorizontal: -16 },
  stripRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16 },
  live: { width: 210, backgroundColor: zinc.sheet, borderWidth: 1, borderColor: zinc.line, borderRadius: 18, padding: 12 },
  liveWho: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  liveName: { flex: 1, fontSize: 13.5, fontWeight: '600', color: zinc.fg },
  liveTitle: { marginTop: 8, fontWeight: '600', fontSize: 14.5, color: zinc.fg },
  step: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepText: { flex: 1, fontSize: 12.5, color: zinc.fg2 },
  bar: { height: 3, borderRadius: 9, backgroundColor: zinc.raisedFill, marginTop: 10, overflow: 'hidden' },
  barFill: { height: 3, width: 80, borderRadius: 9 },
  quiet: { color: zinc.fg3, fontSize: 13.5, marginHorizontal: 4 },
}));
