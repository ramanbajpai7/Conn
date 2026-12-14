import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Bot } from '../components/bot';
import { Icon, RoundIcon } from '../components/icons';
import { Chip, Empty, Head, Label, Pill, Row, RowBody, Rows, Screen, Sub } from '../components/ui';
import { ago, openTeammate, useNow, useTeam, type Teammate } from '../model';
import { Press, Skeleton } from '../motion';
import { go } from '../nav';
import { themed, zinc } from '../theme/zinc';
import { openChat } from './HomeScreen';

type Filter = 'all' | 'needs' | 'working' | 'idle';

function matches(mate: Teammate, filter: Filter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'needs':
      return mate.state === 'needs' || mate.state === 'failed';
    case 'working':
      return mate.state === 'working';
    case 'idle':
      return mate.state === 'idle';
    default: {
      const never: never = filter;
      return never;
    }
  }
}

function poseOf(mate: Teammate) {
  return mate.state === 'working' ? 'working' : mate.state === 'needs' ? 'waiting' : mate.state === 'failed' ? 'failed' : 'idle';
}

export function TeamScreen() {
  const team = useTeam();
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const mates = team.teammates.filter((mate) => matches(mate, filter));
  const n = team.teammates.length;
  const p = team.projects.length;
  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'needs', label: `Needs you · ${team.counts.needs}` },
    { id: 'working', label: `Working · ${team.counts.working}` },
    { id: 'idle', label: 'Idle' },
  ];

  return (
    <Screen>
      <Head
        key="head"
        title="Team"
        sub={<Sub>{`${n} teammate${n === 1 ? '' : 's'} · ${p} project${p === 1 ? '' : 's'}`}</Sub>}
      >
        <Press onPress={() => go.sheet('new')} accessibilityRole="button" accessibilityLabel="New chat" scale={0.94}>
          <RoundIcon name="plus" fill={zinc.fg} color={zinc.ground} />
        </Press>
      </Head>

      {n > 0 ? (
        <ScrollView key="chips" horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipRow}>
          {filters.map((f) => (
            <Chip key={f.id} label={f.label} on={filter === f.id} onPress={() => setFilter(f.id)} />
          ))}
        </ScrollView>
      ) : null}

      <View key="mates">
        <Label>Teammates</Label>
        {team.loading ? (
          <Skeleton height={64} />
        ) : n === 0 ? (
          <View style={styles.emptyBox}>
            <Empty
              art={(
                <View style={styles.bots}>
                  <Bot mark="ring" color="blue" size={40} />
                  <Bot mark="diamond" color="violet" size={48} />
                  <Bot mark="stack" color="green" size={40} />
                </View>
              )}
              title={team.outdated ? 'Update Conn on your computer' : 'No teammates yet'}
              body={team.outdated
                ? 'This phone app shows your teammates, their questions and routines, and the Conn on your computer is too old to send them. Update it there; your chats keep working meanwhile.'
                : "Teammates are made on the computer, in Conn's Team view. Once you have some, they show up here to chat with and answer."}
            />
          </View>
        ) : mates.length === 0 ? (
          <Text style={styles.quiet}>Nobody here right now.</Text>
        ) : (
          <Rows>
            {mates.map((mate) => (
              <Row key={mate.id} onPress={() => openTeammate(mate)} label={`${mate.name}, ${mate.line}`}>
                <Bot mark={mate.mark} color={mate.color} size={40} pose={poseOf(mate)} />
                <RowBody
                  title={mate.name}
                  role={mate.role}
                  when={ago(mate.at, now)}
                  line={mate.line}
                  tone={mate.state === 'needs' ? 'needs' : mate.state === 'working' ? 'working' : mate.state === 'failed' ? 'failed' : undefined}
                />
                {mate.state === 'needs' ? <Pill count={1} /> : null}
              </Row>
            ))}
          </Rows>
        )}
      </View>

      <View key="projects">
        <Label>Projects</Label>
        {team.loading ? (
          <Skeleton height={64} />
        ) : p === 0 ? (
          <Text style={styles.quiet}>Folders open in Conn on the computer show up here.</Text>
        ) : (
          <Rows>
            {team.projects.map((project) => {
              const parts = [`${project.chats} chat${project.chats === 1 ? '' : 's'}`];
              if (project.working > 0) parts.push(`${project.working} working`);
              return (
                <Row key={project.dir} onPress={() => go.project(project.dir)} label={project.name}>
                  <RoundIcon name="folder" />
                  <RowBody title={project.name} line={parts.join(' · ')} />
                  {project.needs > 0 ? <Pill count={project.needs} /> : null}
                  <Icon name="chevron" size={16} color={zinc.fg3} />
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
  chips: { marginHorizontal: -16, marginTop: 14, marginBottom: 4 },
  chipRow: { gap: 8, paddingHorizontal: 16 },
  quiet: { color: zinc.fg3, fontSize: 13.5, marginHorizontal: 4 },
  emptyBox: { backgroundColor: zinc.sheet, borderWidth: 1, borderColor: zinc.line, borderRadius: 18 },
  bots: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginBottom: 4 },
}));
