import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Bot } from '../components/bot';
import { RoundIcon } from '../components/icons';
import { Btn, Empty, Head, Label, Row, RowBody, Rows, Screen, Sub } from '../components/ui';
import { ago, runRoutine, until, useNow, useSchedule, useTeammates, type Routine } from '../model';
import { Check, wait } from '../motion';
import { haptic } from '../prefs';
import { themed, zinc } from '../theme/zinc';
import { openChat } from './HomeScreen';

// Run now: spins while the computer starts it, says Started, comes back.
function RunNow({ routine }: { routine: Routine }) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'started'>('idle');
  async function run(): Promise<void> {
    haptic.tap();
    setPhase('busy');
    const [ok] = await Promise.all([runRoutine(routine.id), wait(900)]);
    if (!ok) {
      setPhase('idle');
      return;
    }
    setPhase('started');
    haptic.settle();
    await wait(1600);
    setPhase('idle');
  }
  if (phase === 'started') {
    return (
      <Btn label="Started" small locked={false}>
        <Check size={14} />
      </Btn>
    );
  }
  return <Btn label={phase === 'busy' ? 'Starting' : 'Run now'} small busy={phase === 'busy'} onPress={() => void run()} />;
}

export function ScheduleScreen() {
  const schedule = useSchedule();
  const mates = useTeammates();
  const now = useNow();
  const mateOf = (id?: string) => (id ? mates.find((t) => t.id === id) : undefined);
  const next = schedule.upcoming[0];
  const n = schedule.upcoming.length;

  const art = (routine: Routine) => {
    const mate = mateOf(routine.teammate);
    return mate ? <Bot mark={mate.mark} color={mate.color} size={36} /> : <RoundIcon name="schedule" size={36} />;
  };

  return (
    <Screen>
      <Head
        key="head"
        title="Schedule"
        sub={<Sub>{n === 0 ? 'No routines yet' : `${n} routine${n === 1 ? '' : 's'}${next ? ` · next ${until(next.nextAt, now).toLowerCase()}` : ''}`}</Sub>}
      />
      {n === 0 ? (
        <View key="empty" style={styles.emptyBox}>
          <Empty
            art={<RoundIcon name="schedule" size={54} color={zinc.fg2} />}
            title="Nothing scheduled"
            body="Routines are set up on the computer, in Conn's Schedule. Their next runs and last results show up here, and you can start one from the phone."
          />
        </View>
      ) : null}
      {n > 0 ? (
        <View key="upcoming">
          <Label>Coming up</Label>
          <Rows>
            {schedule.upcoming.map((routine) => (
              <Row key={routine.id}>
                {art(routine)}
                <RowBody title={routine.name} line={`${until(routine.nextAt, now)} · ${routine.every}`} />
                <RunNow routine={routine} />
              </Row>
            ))}
          </Rows>
        </View>
      ) : null}
      {schedule.runs.length > 0 ? (
        <View key="runs">
          <Label>Last runs</Label>
          <Rows>
            {schedule.runs.map((routine) => {
              const last = routine.last!;
              const mate = mateOf(routine.teammate);
              return (
                <Row key={routine.id} onPress={mate?.chat ? () => openChat(mate.chat) : undefined} label={routine.name}>
                  {art(routine)}
                  <RowBody
                    title={routine.name}
                    when={ago(last.at, now)}
                    line={`${last.state === 'failed' ? 'Failed' : 'Done'} · ${last.line}`}
                    tone={last.state === 'failed' ? 'failed' : undefined}
                  />
                </Row>
              );
            })}
          </Rows>
        </View>
      ) : null}
      <Text key="pad" style={styles.pad}> </Text>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  emptyBox: { marginTop: 22, backgroundColor: zinc.sheet, borderWidth: 1, borderColor: zinc.line, borderRadius: 18 },
  pad: { height: 1 },
}));
