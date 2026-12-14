import { StyleSheet, Text, View } from 'react-native';
import { chat } from '../chat';
import { AgentBadge, Icon, RoundIcon } from '../components/icons';
import { PanelHead } from '../components/panel-head';
import { Dot, Label, Pill, Row, RowBody, Rows, Screen } from '../components/ui';
import { useEffect } from 'react';
import { ago, loadFacts, useNow, useProject, type ChatRow } from '../model';
import { Press } from '../motion';
import { go } from '../nav';
import { themed, zinc } from '../theme/zinc';

function ChatRows({ rows, now }: { rows: readonly ChatRow[]; now: number }) {
  return (
    <Rows>
      {rows.map((row) => (
        <Row key={row.id} onPress={() => chat.open(row.id)} label={`${row.title}, ${row.line}`}>
          <AgentBadge provider={row.provider} />
          <RowBody
            title={row.title}
            when={ago(row.at, now)}
            line={row.line}
            tone={row.state === 'needs' ? 'needs' : row.state === 'working' ? 'working' : undefined}
          />
          {row.needs > 0 ? <Pill count={row.needs} /> : null}
        </Row>
      ))}
    </Rows>
  );
}

export function ProjectScreen({ dir }: { dir: string }) {
  const project = useProject(dir);
  const now = useNow();
  // Branch and uncommitted lines cost the computer a git call: once per visit.
  useEffect(() => {
    loadFacts(dir);
  }, [dir]);
  const name = project?.name ?? dir.split('/').pop() ?? dir;
  const home = dir.replace(/^\/(home|Users)\/[^/]+/, '~');
  return (
    <View style={styles.fill}>
      <PanelHead
        onBack={() => go.project(null)}
        art={<RoundIcon name="folder" />}
        title={name}
        sub={<Text style={styles.path} numberOfLines={1}>{home}</Text>}
      />
      <Screen top={12} bottom={40} inset={false}>
        <View key="facts" style={styles.facts}>
          {project?.branch ? (
            <View style={styles.fact}>
              <Icon name="branch" size={14} color={zinc.fg2} />
              <Text style={styles.factText}>{project.branch}</Text>
            </View>
          ) : null}
          {project?.changes ? (
            <View style={styles.fact}>
              <Text style={[styles.factText, { color: zinc.working, fontWeight: '600' }]}>+{project.changes.added}</Text>
              <Text style={[styles.factText, { color: zinc.failed, fontWeight: '600' }]}>−{project.changes.removed}</Text>
              <Text style={styles.factText}>uncommitted</Text>
            </View>
          ) : null}
          {project && project.working > 0 ? (
            <View style={styles.fact}>
              <Dot pulse />
              <Text style={styles.factText}>{project.working} working</Text>
            </View>
          ) : null}
        </View>
        <Press
          key="new"
          onPress={() => chat.newChat(dir, name)}
          accessibilityRole="button"
          accessibilityLabel={`New chat in ${name}`}
          scale={0.98}
          style={styles.newchat}
          pressedStyle={styles.newchatDown}
        >
          <Icon name="plus" size={18} color={zinc.fg2} width={2.2} />
          <Text style={styles.newchatText}>New chat in {name}</Text>
        </Press>
        <View key="chats">
          <Label count={project?.chats.length ?? 0}>Chats</Label>
          {project && project.chats.length > 0 ? (
            <ChatRows rows={project.chats} now={now} />
          ) : (
            <Text style={styles.quiet}>No open chats in {name}.</Text>
          )}
        </View>
        {project && project.done.length > 0 ? (
          <View key="done">
            <Label count={project.done.length}>Done</Label>
            <ChatRows rows={project.done} now={now} />
          </View>
        ) : null}
      </Screen>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1, backgroundColor: zinc.ground },
  path: { fontSize: 12.5, color: zinc.fg2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: 2 },
  fact: { height: 30, paddingHorizontal: 10, borderRadius: 99, backgroundColor: zinc.raisedFill, flexDirection: 'row', alignItems: 'center', gap: 6 },
  factText: { color: zinc.fg2, fontSize: 12.5 },
  newchat: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: zinc.line2,
    marginTop: 14,
  },
  newchatDown: { backgroundColor: zinc.hover },
  newchatText: { color: zinc.fg2, fontWeight: '600', fontSize: 15 },
  quiet: { color: zinc.fg3, fontSize: 13.5, marginHorizontal: 4 },
}));
