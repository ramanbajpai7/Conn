import { StyleSheet, Text, View } from 'react-native';
import { chat } from '../chat';
import { useNewChatTargets } from '../model';
import { Press } from '../motion';
import { go, useNav } from '../nav';
import { themed, zinc } from '../theme/zinc';
import { Bot } from './bot';
import { RoundIcon } from './icons';
import { Sheet, ui } from './ui';

function Pick({ art, title, sub, onPress }: { art: React.ReactNode; title: string; sub: string; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={styles.pick} pressedStyle={styles.down} scale={0.98}>
      {art}
      <View style={styles.body}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.sub}>{sub}</Text>
      </View>
    </Press>
  );
}

// New chat: with a teammate first, then a plain chat in a project.
export function NewChatSheet() {
  const nav = useNav();
  const targets = useNewChatTargets();
  const close = () => go.sheet(null);
  return (
    <Sheet open={nav.sheet === 'new'} onClose={close} title="New chat">
      <Text style={ui.sheetSub}>With a teammate</Text>
      {targets.teammates.length === 0 ? (
        <Text style={styles.quiet}>Teammates are made on the computer, in Conn's Team view.</Text>
      ) : (
        targets.teammates.map((mate) => (
          <Pick
            key={mate.id}
            art={<Bot mark={mate.mark} color={mate.color} size={38} />}
            title={mate.name}
            sub={mate.role}
            onPress={() => {
              close();
              if (mate.chat) chat.open(mate.chat);
            }}
          />
        ))
      )}
      <Text style={ui.sheetSub}>In a project</Text>
      {targets.projects.length === 0 ? (
        <Pick
          art={<RoundIcon name="folder" />}
          title="The computer's open folder"
          sub="Plain chat on Claude"
          onPress={() => {
            close();
            chat.newChat();
          }}
        />
      ) : (
        targets.projects.map((project) => (
          <Pick
            key={project.dir}
            art={<RoundIcon name="folder" />}
            title={project.name}
            sub="Plain chat on Claude"
            onPress={() => {
              go.project(project.dir);
              chat.newChat(project.dir, project.name);
            }}
          />
        ))
      )}
    </Sheet>
  );
}

const styles = themed(() => StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 4, borderRadius: 12 },
  down: { backgroundColor: zinc.hover },
  body: { flex: 1, minWidth: 0 },
  title: { color: zinc.fg, fontSize: 15, fontWeight: '700' },
  sub: { color: zinc.fg2, fontSize: 12.5 },
  quiet: { color: zinc.fg3, fontSize: 13.5, paddingVertical: 8, paddingHorizontal: 4 },
}));
