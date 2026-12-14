import { useEffect, type ReactElement, type ReactNode } from 'react';
import { Animated, BackHandler, StyleSheet, useWindowDimensions, View } from 'react-native';
import { chat, peekScreen, useScreen } from '../chat';
import { adoptTicket } from '../conn-live';
import { LinkBanner, SyncBar } from '../components/link-banner';
import { NewChatSheet } from '../components/new-chat-sheet';
import { TabBar } from '../components/tab-bar';
import { useHome, useLink } from '../model';
import { useLinger, useOpen } from '../motion';
import { go, peekNav, useNav } from '../nav';
import { zinc } from '../theme/zinc';
import { ChatScreen } from './ChatScreen';
import { HomeScreen } from './HomeScreen';
import { ProjectScreen } from './ProjectScreen';
import { Scan } from './Scan';
import { ScheduleScreen } from './ScheduleScreen';
import { TeamScreen } from './TeamScreen';
import { YouScreen } from './YouScreen';

// A screen that slides in from the right over what is under it, and stays
// drawn while it slides back out.
function Slide({ open, children, z }: { open: boolean; children: ReactNode; z: number }) {
  const { width } = useWindowDimensions();
  const t = useOpen(open, 280);
  const kept = useLinger(open ? true : null, 300);
  if (!kept) return null;
  return (
    <Animated.View
      pointerEvents={open ? 'auto' : 'none'}
      style={[
        StyleSheet.absoluteFill,
        { zIndex: z, backgroundColor: zinc.ground, transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

function Tabs() {
  const nav = useNav();
  if (nav.you) return <YouScreen key="you" />;
  switch (nav.tab) {
    case 'home':
      return <HomeScreen key="home" />;
    case 'team':
      return <TeamScreen key="team" />;
    case 'schedule':
      return <ScheduleScreen key="schedule" />;
    default: {
      const never: never = nav.tab;
      return never;
    }
  }
}

export function Shell(): ReactElement {
  const screen = useScreen();
  const nav = useNav();
  const link = useLink();
  const home = useHome();
  const project = useLinger(nav.project, 300);
  const inChat = screen.name === 'chat';

  // Android's back: closes the top thing first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const now = peekNav();
      if (peekScreen().name === 'chat') chat.back();
      else if (now.sheet) go.sheet(null);
      else if (now.project) go.project(null);
      else if (now.you) go.you(false);
      else if (now.pairing) go.pairing(false);
      else if (now.tab !== 'home') go.tab('home');
      else return false;
      return true;
    });
    return () => sub.remove();
  }, []);

  if (link.phase === 'unpaired' || nav.pairing) {
    return (
      <Scan
        onCancel={link.phase === 'unpaired' ? undefined : () => go.pairing(false)}
        onText={async (raw) => {
          const ok = await adoptTicket(raw);
          if (ok) go.pairing(false);
          return ok;
        }}
      />
    );
  }

  return (
    <View style={styles.root}>
      <Tabs />
      <TabBar />
      <Slide open={nav.project !== null} z={9}>
        {project ? <ProjectScreen dir={project} /> : null}
      </Slide>
      <Slide open={inChat} z={10}>
        <ChatScreen />
      </Slide>
      <View style={styles.top} pointerEvents="box-none">
        <NewChatSheet />
      </View>
      <SyncBar on={home.syncing} />
      <LinkBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { ...StyleSheet.absoluteFill, zIndex: 20 },
});
